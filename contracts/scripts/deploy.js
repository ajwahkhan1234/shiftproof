// Deploys tPKR, PayrollEscrow and WalletFactory, sets provincial minimum wages,
// and prepares the demo employer used by Payday Panic.
//
//   npx hardhat run scripts/deploy.js --network baseSepolia
//   npx hardhat run scripts/deploy.js --network localhost
//
// Writes deployments/<network>.json and ../api/_lib/chain/deployment.json.
const fs = require("node:fs");
const path = require("node:path");
const { ethers, network } = require("hardhat");

const DISPUTE_WINDOW = Number(process.env.DISPUTE_WINDOW || 120); // 2 min demo; 86400 in production

// Monthly minimum wage ÷ 208 hours (26 days × 8 h), rounded up to the rupee.
// Punjab, Sindh and KP notified Rs 40,000 from mid-2025; federal is Rs 37,000.
// Confirm current figures before a demo.
const PROVINCES = [
  { id: 0, name: "Islamabad (federal)", monthly: 37000 },
  { id: 1, name: "Punjab", monthly: 40000 },
  { id: 2, name: "Sindh", monthly: 40000 },
  { id: 3, name: "Khyber Pakhtunkhwa", monthly: 40000 },
  { id: 4, name: "Balochistan", monthly: 37000 },
];
const hourly = (m) => Math.ceil(m / 208);

async function main() {
  const [deployer] = await ethers.getSigners();
  const provider = ethers.provider;
  const arbiter = new ethers.Wallet(process.env.ARBITER_KEY, provider);
  const demo = new ethers.Wallet(process.env.DEMO_EMPLOYER_KEY, provider);
  const startBlock = await provider.getBlockNumber();
  console.log(`network ${network.name}, deployer ${deployer.address}`);
  console.log(`balance ${ethers.formatEther(await provider.getBalance(deployer.address))} ETH`);

  const token = await ethers.deployContract("TestRupee");
  await token.waitForDeployment();
  const escrow = await ethers.deployContract("PayrollEscrow", [await token.getAddress(), arbiter.address, DISPUTE_WINDOW]);
  await escrow.waitForDeployment();
  const factory = await ethers.deployContract("WalletFactory");
  await factory.waitForDeployment();
  console.log("tPKR", await token.getAddress());
  console.log("PayrollEscrow", await escrow.getAddress());
  console.log("WalletFactory", await factory.getAddress());

  // Gas for the arbiter and the demo employer, from the deployer.
  const gas = ethers.parseEther(process.env.FUND_EACH || "0.002");
  for (const who of [arbiter, demo]) {
    if ((await provider.getBalance(who.address)) < gas) {
      await (await deployer.sendTransaction({ to: who.address, value: gas })).wait();
    }
  }

  for (const p of PROVINCES) {
    await (await escrow.connect(arbiter).setMinWage(p.id, ethers.parseEther(String(hourly(p.monthly))))).wait();
  }

  // Demo employer for Payday Panic: separate from every real account.
  await (await token.connect(demo).faucet()).wait();
  await (await token.connect(demo).approve(await escrow.getAddress(), ethers.MaxUint256)).wait();
  await (await escrow.connect(demo).registerEmployer()).wait();
  await (await escrow.connect(demo).deposit(ethers.parseEther("200000"))).wait();

  const net = await provider.getNetwork();
  const out = {
    network: network.name,
    chainId: Number(net.chainId),
    startBlock,
    disputeWindow: DISPUTE_WINDOW,
    token: await token.getAddress(),
    escrow: await escrow.getAddress(),
    factory: await factory.getAddress(),
    arbiter: arbiter.address,
    relayer: deployer.address,
    demoEmployer: demo.address,
    provinces: PROVINCES.map((p) => ({ ...p, hourly: hourly(p.monthly) })),
    deployedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.join(__dirname, "../deployments"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, `../deployments/${network.name}.json`), JSON.stringify(out, null, 2));
  if (network.name !== "hardhat") {
    fs.writeFileSync(path.join(__dirname, "../../api/_lib/chain/deployment.js"),
      `// Written by contracts/scripts/deploy.js (${network.name}).\nexport const DEPLOYMENT = ${JSON.stringify(out, null, 2)};\n`);
  }
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
