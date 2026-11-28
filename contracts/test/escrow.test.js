const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { passkeyWallet, siteDevice } = require("./helpers.cjs");

const R = (n) => ethers.parseEther(String(n)); // rupees -> wei
const WINDOW = 120; // demo dispute window: 2 minutes
const SINDH = 2;
const MIN_RATE = R(193); // Rs 40,000 / 208 h, rounded up

async function deploy() {
  const [owner, arbiter, employer, worker, stranger, relayer] = await ethers.getSigners();
  const token = await ethers.deployContract("TestRupee");
  const escrow = await ethers.deployContract("PayrollEscrow", [await token.getAddress(), arbiter.address, WINDOW]);
  const factory = await ethers.deployContract("WalletFactory");
  await escrow.connect(arbiter).setMinWage(SINDH, MIN_RATE);

  const site = siteDevice();
  await token.connect(employer).faucet();
  await token.connect(employer).approve(await escrow.getAddress(), ethers.MaxUint256);
  await escrow.connect(employer).registerEmployer();
  await escrow.connect(employer).addWorker(worker.address);
  await escrow.connect(employer).addSite(site.address, ethers.id("geo"), SINDH);
  await escrow.connect(employer).deposit(R(10_000));
  return { owner, arbiter, employer, worker, stranger, relayer, token, escrow, factory, site };
}

/** A shift starting a minute from now, `hours` long, at the minimum rate unless given. */
async function shift(ctx, { hours = 8, rate = MIN_RATE } = {}) {
  const now = await time.latest();
  const start = now + 60;
  const end = start + hours * 3600;
  const tx = await ctx.escrow.connect(ctx.employer).createShift(ctx.worker.address, 0, start, end, rate);
  const rc = await tx.wait();
  const ev = rc.logs.map((l) => ctx.escrow.interface.parseLog(l)).find((e) => e && e.name === "ShiftCreated");
  return { id: ev.args.shiftId, start, end };
}

async function checkIn(ctx, id, at) {
  const sig = await ctx.site.proof(ctx.escrow, 0, at);
  return ctx.escrow.connect(ctx.worker).checkIn(id, at, sig, ethers.id("loc"), true);
}
async function checkOut(ctx, id, at) {
  const sig = await ctx.site.proof(ctx.escrow, 0, at);
  return ctx.escrow.connect(ctx.worker).checkOut(id, at, sig, ethers.id("loc"), true);
}

describe("PayrollEscrow", () => {
  let ctx;
  beforeEach(async () => { ctx = await deploy(); });

  it("happy path: deposit, create, check in, check out, wait, release — worker paid", async () => {
    const s = await shift(ctx);
    const pay = MIN_RATE * 8n;
    expect((await ctx.escrow.employers(ctx.employer.address)).locked).to.equal(pay);

    await time.increaseTo(s.start);
    await checkIn(ctx, s.id, s.start);
    await time.increaseTo(s.end);
    await checkOut(ctx, s.id, s.end);
    await time.increase(WINDOW);

    await expect(ctx.escrow.connect(ctx.stranger).release(s.id))
      .to.emit(ctx.escrow, "Released").withArgs(s.id, ctx.worker.address, pay, 0);
    expect(await ctx.token.balanceOf(ctx.worker.address)).to.equal(pay);
    expect((await ctx.escrow.employers(ctx.employer.address)).locked).to.equal(0);
  });

  it("a shift below the minimum wage reverts", async () => {
    await expect(shift(ctx, { rate: MIN_RATE / 2n }))
      .to.be.revertedWithCustomError(ctx.escrow, "BelowMinimumWage").withArgs(MIN_RATE / 2n, MIN_RATE);
  });

  it("a shift without enough balance reverts", async () => {
    await expect(shift(ctx, { hours: 16, rate: R(1000) }))
      .to.be.revertedWithCustomError(ctx.escrow, "InsufficientUnlocked");
  });

  it("only linked workers get shifts", async () => {
    const now = await time.latest();
    await expect(ctx.escrow.connect(ctx.employer).createShift(ctx.stranger.address, 0, now + 60, now + 3660, MIN_RATE))
      .to.be.revertedWithCustomError(ctx.escrow, "WorkerNotLinked");
  });

  it("only the assigned worker can check in", async () => {
    const s = await shift(ctx);
    await time.increaseTo(s.start);
    const sig = await ctx.site.proof(ctx.escrow, 0, s.start);
    await expect(ctx.escrow.connect(ctx.stranger).checkIn(s.id, s.start, sig, ethers.ZeroHash, true))
      .to.be.revertedWithCustomError(ctx.escrow, "NotShiftWorker");
    // nor can the employer forge one on the worker's behalf
    await expect(ctx.escrow.connect(ctx.employer).checkIn(s.id, s.start, sig, ethers.ZeroHash, true))
      .to.be.revertedWithCustomError(ctx.escrow, "NotShiftWorker");
  });

  it("forged, expired, future and reused QR proofs revert", async () => {
    const s = await shift(ctx);
    await time.increaseTo(s.start);
    const forger = siteDevice();
    const forged = await forger.proof(ctx.escrow, 0, s.start);
    await expect(ctx.escrow.connect(ctx.worker).checkIn(s.id, s.start, forged, ethers.ZeroHash, true))
      .to.be.revertedWithCustomError(ctx.escrow, "BadSiteSignature");

    const future = (await time.latest()) + 600;
    const sigF = await ctx.site.proof(ctx.escrow, 0, future);
    await expect(ctx.escrow.connect(ctx.worker).checkIn(s.id, future, sigF, ethers.ZeroHash, true))
      .to.be.revertedWithCustomError(ctx.escrow, "ProofFromFuture");

    // a proof replayed from another contract/chain doesn't verify here
    const other = await ethers.deployContract("PayrollEscrow", [await ctx.token.getAddress(), ctx.arbiter.address, WINDOW]);
    const sigOther = await ctx.site.proof(other, 0, s.start);
    await expect(ctx.escrow.connect(ctx.worker).checkIn(s.id, s.start, sigOther, ethers.ZeroHash, true))
      .to.be.revertedWithCustomError(ctx.escrow, "BadSiteSignature");

    await checkIn(ctx, s.id, s.start);
    // the same code can't also be used to check out
    const same = await ctx.site.proof(ctx.escrow, 0, s.start + 1);
    await time.increaseTo(s.start + 13 * 3600);
    await expect(ctx.escrow.connect(ctx.worker).checkOut(s.id, s.start + 1, same, ethers.ZeroHash, true))
      .to.be.revertedWithCustomError(ctx.escrow, "ProofExpired");
  });

  it("each site proof is accepted once per shift", async () => {
    const s = await shift(ctx);
    await time.increaseTo(s.start + 100);
    await checkIn(ctx, s.id, s.start);
    const sig = await ctx.site.proof(ctx.escrow, 0, s.start);
    await expect(ctx.escrow.connect(ctx.worker).checkOut(s.id, s.start, sig, ethers.ZeroHash, true))
      .to.be.revertedWithCustomError(ctx.escrow, "BadTimes");
  });

  it("offline: a proof signed hours ago still counts, with the site's time", async () => {
    const s = await shift(ctx, { hours: 4 });
    await time.increaseTo(s.start + 5 * 3600); // signal came back long after the shift
    await checkIn(ctx, s.id, s.start);
    await checkOut(ctx, s.id, s.end);
    const sh = await ctx.escrow.getShift(s.id);
    expect(sh.checkIn).to.equal(s.start);
    expect(sh.payable_).to.equal(MIN_RATE * 4n);
  });

  it("release before the window ends reverts, and double release reverts", async () => {
    const s = await shift(ctx);
    await time.increaseTo(s.start);
    await checkIn(ctx, s.id, s.start);
    await time.increaseTo(s.end);
    await checkOut(ctx, s.id, s.end);
    await expect(ctx.escrow.release(s.id)).to.be.revertedWithCustomError(ctx.escrow, "WindowOpen");
    await time.increase(WINDOW);
    await ctx.escrow.release(s.id);
    await expect(ctx.escrow.release(s.id)).to.be.revertedWithCustomError(ctx.escrow, "WrongStatus");
  });

  it("a dispute freezes payout and resolve splits it", async () => {
    const s = await shift(ctx, { hours: 2 });
    await time.increaseTo(s.start);
    await checkIn(ctx, s.id, s.start);
    await time.increaseTo(s.end);
    await checkOut(ctx, s.id, s.end);
    await ctx.escrow.connect(ctx.employer).dispute(s.id, ethers.id("left early"));
    await time.increase(WINDOW);
    await expect(ctx.escrow.release(s.id)).to.be.revertedWithCustomError(ctx.escrow, "WrongStatus");
    await expect(ctx.escrow.connect(ctx.employer).resolve(s.id, 1)).to.be.revertedWithCustomError(ctx.escrow, "NotArbiter");

    const locked = MIN_RATE * 2n;
    const before = (await ctx.escrow.employers(ctx.employer.address)).balance;
    await ctx.escrow.connect(ctx.arbiter).resolve(s.id, MIN_RATE);
    expect(await ctx.token.balanceOf(ctx.worker.address)).to.equal(MIN_RATE);
    expect((await ctx.escrow.employers(ctx.employer.address)).balance).to.equal(before + locked - MIN_RATE);
  });

  it("a dispute after the window closes reverts", async () => {
    const s = await shift(ctx, { hours: 1 });
    await time.increaseTo(s.start);
    await checkIn(ctx, s.id, s.start);
    await time.increaseTo(s.end);
    await checkOut(ctx, s.id, s.end);
    await time.increase(WINDOW);
    await expect(ctx.escrow.connect(ctx.worker).dispute(s.id, ethers.ZeroHash))
      .to.be.revertedWithCustomError(ctx.escrow, "WindowClosed");
  });

  it("the employer can't withdraw locked funds", async () => {
    await shift(ctx); // locks 8h of pay
    const e = await ctx.escrow.employers(ctx.employer.address);
    await expect(ctx.escrow.connect(ctx.employer).withdraw(e.balance + 1n))
      .to.be.revertedWithCustomError(ctx.escrow, "InsufficientUnlocked");
    await ctx.escrow.connect(ctx.employer).withdraw(e.balance); // the unlocked part is fine
  });

  it("a partial shift pays proportionally; the rest returns to the employer", async () => {
    const s = await shift(ctx, { hours: 8 });
    await time.increaseTo(s.start + 3600);
    await checkIn(ctx, s.id, s.start + 3600);       // an hour late
    await time.increaseTo(s.start + 5 * 3600);
    await checkOut(ctx, s.id, s.start + 5 * 3600);  // left three hours early
    await time.increase(WINDOW);
    await expect(ctx.escrow.release(s.id))
      .to.emit(ctx.escrow, "Released").withArgs(s.id, ctx.worker.address, MIN_RATE * 4n, MIN_RATE * 4n);
  });

  it("pay is capped at the scheduled shift", async () => {
    const s = await shift(ctx, { hours: 2 });
    await time.increaseTo(s.start + 6 * 3600);
    await checkIn(ctx, s.id, s.start - 1200);           // 20 min early
    await expect(checkOut(ctx, s.id, s.start + 5 * 3600)).to.not.be.reverted; // stayed 3h late
    expect((await ctx.escrow.getShift(s.id)).payable_).to.equal(MIN_RATE * 2n);
  });

  it("a failed geofence flags the shift but never blocks it", async () => {
    const s = await shift(ctx, { hours: 1 });
    await time.increaseTo(s.start);
    const sig = await ctx.site.proof(ctx.escrow, 0, s.start);
    await expect(ctx.escrow.connect(ctx.worker).checkIn(s.id, s.start, sig, ethers.id("far"), false))
      .to.emit(ctx.escrow, "CheckedIn").withArgs(s.id, ctx.worker.address, s.start, ethers.id("far"), true);
    expect((await ctx.escrow.getShift(s.id)).flagged).to.equal(true);
  });

  it("cancel works before the start, not after a check-in, and not while a proof could still sync", async () => {
    const a = await shift(ctx, { hours: 1 });
    await ctx.escrow.connect(ctx.employer).cancelShift(a.id);

    const b = await shift(ctx, { hours: 1 });
    await time.increaseTo(b.start + 10);
    await expect(ctx.escrow.connect(ctx.employer).cancelShift(b.id))
      .to.be.revertedWithCustomError(ctx.escrow, "TooEarlyToCancel");
    await checkIn(ctx, b.id, b.start);
    await expect(ctx.escrow.connect(ctx.employer).cancelShift(b.id))
      .to.be.revertedWithCustomError(ctx.escrow, "WrongStatus");

    const c = await shift(ctx, { hours: 1 });
    await time.increaseTo(c.end + 12 * 3600);
    await ctx.escrow.connect(ctx.employer).cancelShift(c.id); // a real no-show
  });

  it("a forgotten check-out closes at the scheduled end, flagged", async () => {
    const s = await shift(ctx, { hours: 3 });
    await time.increaseTo(s.start);
    await checkIn(ctx, s.id, s.start);
    await expect(ctx.escrow.closeWithoutCheckout(s.id)).to.be.revertedWithCustomError(ctx.escrow, "WindowOpen");
    await time.increaseTo(s.end + 12 * 3600);
    await ctx.escrow.closeWithoutCheckout(s.id);
    const sh = await ctx.escrow.getShift(s.id);
    expect(sh.flagged).to.equal(true);
    expect(sh.payable_).to.equal(MIN_RATE * 3n);
  });

  it("pause blocks new deposits and shifts, never release, dispute or resolve", async () => {
    const a = await shift(ctx, { hours: 1 });
    const b = await shift(ctx, { hours: 1 });
    await time.increaseTo(a.start);
    await checkIn(ctx, a.id, a.start);
    await checkIn(ctx, b.id, b.start);
    await time.increaseTo(a.end);
    await checkOut(ctx, a.id, a.end);
    await checkOut(ctx, b.id, b.end);

    await ctx.escrow.connect(ctx.owner).pause();
    await expect(ctx.escrow.connect(ctx.employer).deposit(R(1))).to.be.revertedWithCustomError(ctx.escrow, "EnforcedPause");
    await expect(shift(ctx)).to.be.revertedWithCustomError(ctx.escrow, "EnforcedPause");

    await ctx.escrow.connect(ctx.worker).dispute(b.id, ethers.id("short paid"));
    await time.increase(WINDOW);
    await ctx.escrow.release(a.id);
    await ctx.escrow.connect(ctx.arbiter).resolve(b.id, MIN_RATE);
    expect(await ctx.token.balanceOf(ctx.worker.address)).to.equal(MIN_RATE * 2n);
  });

  it("there is no way to edit a recorded check-in", async () => {
    const s = await shift(ctx, { hours: 1 });
    await time.increaseTo(s.start + 30);
    await checkIn(ctx, s.id, s.start + 30);
    await expect(checkIn(ctx, s.id, s.start + 20)).to.be.revertedWithCustomError(ctx.escrow, "WrongStatus");
    const fns = ctx.escrow.interface.fragments.filter((f) => f.type === "function").map((f) => f.name);
    expect(fns.some((n) => /edit|update|set(Shift|Check)/i.test(n))).to.equal(false);
  });

  it("separation of duties: the deployer can't be the arbiter", async () => {
    const [owner] = await ethers.getSigners();
    await expect(ethers.deployContract("PayrollEscrow", [await ctx.token.getAddress(), owner.address, WINDOW]))
      .to.be.revertedWithCustomError(ctx.escrow, "SameAsOwner");
  });

  it("role checks: workers can't call employer functions; only the arbiter sets wages", async () => {
    await expect(ctx.escrow.connect(ctx.worker).addWorker(ctx.worker.address)).to.be.revertedWithCustomError(ctx.escrow, "NotEmployer");
    await expect(ctx.escrow.connect(ctx.employer).setMinWage(SINDH, 1)).to.be.revertedWithCustomError(ctx.escrow, "NotArbiter");
    await expect(ctx.escrow.connect(ctx.employer).pause()).to.be.revertedWithCustomError(ctx.escrow, "OwnableUnauthorizedAccount");
  });
});

describe("Passkey wallets (gas paid by the relayer)", () => {
  it("a worker on a passkey wallet clocks in, out and gets paid without holding ETH", async () => {
    const ctx = await deploy();
    const emp = await passkeyWallet(ctx.factory, ctx.relayer);
    const wkr = await passkeyWallet(ctx.factory, ctx.relayer);
    expect(await ethers.provider.getBalance(wkr.address)).to.equal(0n);

    await emp.call(ctx.token, "faucet", []);
    await emp.call(ctx.token, "approve", [await ctx.escrow.getAddress(), ethers.MaxUint256]);
    await emp.call(ctx.escrow, "registerEmployer", []);
    await emp.call(ctx.escrow, "addWorker", [wkr.address]);
    await emp.call(ctx.escrow, "addSite", [ctx.site.address, ethers.id("geo"), SINDH]);
    await emp.call(ctx.escrow, "deposit", [R(5000)]);
    const now = await time.latest();
    const start = now + 60, end = start + 3600;
    await emp.call(ctx.escrow, "createShift", [wkr.address, 1, start, end, MIN_RATE]);
    const id = (await ctx.escrow.shiftCount()) - 1n;

    await time.increaseTo(start);
    await wkr.call(ctx.escrow, "checkIn", [id, start, await ctx.site.proof(ctx.escrow, 1, start), ethers.ZeroHash, true]);
    await time.increaseTo(end);
    await wkr.call(ctx.escrow, "checkOut", [id, end, await ctx.site.proof(ctx.escrow, 1, end), ethers.ZeroHash, true]);
    await time.increase(WINDOW);
    await ctx.escrow.release(id);
    expect(await ctx.token.balanceOf(wkr.address)).to.equal(MIN_RATE);
  });

  it("a signature for one call can't be reused or redirected", async () => {
    const ctx = await deploy();
    const w = await passkeyWallet(ctx.factory, ctx.relayer);
    const to = await ctx.token.getAddress();
    const data = ctx.token.interface.encodeFunctionData("faucet", []);
    const auth = w.key.sign(await w.wallet.digest(to, data));
    await w.wallet.execute(to, data, auth);
    await expect(w.wallet.execute(to, data, auth)).to.be.revertedWithCustomError(w.wallet, "BadSignature");
    const other = ctx.token.interface.encodeFunctionData("approve", [ctx.stranger.address, 1]);
    const auth2 = w.key.sign(await w.wallet.digest(to, data));
    await expect(w.wallet.execute(to, other, auth2)).to.be.revertedWithCustomError(w.wallet, "BadSignature");
  });

  it("the wallet bubbles the escrow's real revert reason", async () => {
    const ctx = await deploy();
    const w = await passkeyWallet(ctx.factory, ctx.relayer);
    await expect(w.call(ctx.escrow, "addWorker", [ctx.worker.address]))
      .to.be.revertedWithCustomError(ctx.escrow, "NotEmployer");
  });

  it("the faucet has a cooldown", async () => {
    const ctx = await deploy();
    await expect(ctx.token.connect(ctx.employer).faucet()).to.be.revertedWithCustomError(ctx.token, "FaucetCooldown");
  });
});
