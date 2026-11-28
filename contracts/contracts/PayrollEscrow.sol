// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @title PayrollEscrow — ShiftProof's wage escrow
/// @notice An employer locks a shift's full pay before it starts. The worker
/// proves arrival and departure with a code signed by the site's device. After
/// a short dispute window anyone can release the pay — the employer cannot stop
/// it, edit the hours, or take the locked money back.
///
/// Rules enforced here, whatever the app does:
///  * a shift can't exist unless its full pay is already locked;
///  * the hourly rate can't be below the site's provincial minimum wage;
///  * check-in and check-out are written once and never edited;
///  * pay = rate × verified hours, capped at the scheduled shift;
///  * pause stops new deposits and new shifts, never release/dispute/resolve.
contract PayrollEscrow is ReentrancyGuard, Pausable, Ownable {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------- types
    enum Status { None, Scheduled, CheckedIn, CheckedOut, Disputed, Paid, Resolved, Cancelled }

    struct Employer {
        bool registered;
        uint256 balance; // unlocked: free to lock or withdraw
        uint256 locked;  // owed to scheduled shifts: never withdrawable
    }

    struct Site {
        address employer;
        address signer;   // key on the supervisor device that signs the QR
        bytes32 geoHash;  // hash of the rounded site location; exact coordinates stay off-chain
        uint8 province;
    }

    struct Shift {
        address employer;
        address worker;
        uint32 siteId;
        uint64 start;
        uint64 end;
        uint64 checkIn;      // site-signed time, not tx arrival time (offline-safe)
        uint64 checkOut;
        uint64 disputeEnds;
        Status status;
        bool flagged;        // geofence failed: reviewed, never blocked
        uint256 rate;        // tPKR wei per hour
        uint256 locked;      // full scheduled pay, locked at creation
        uint256 payable_;    // computed at check-out
    }

    // ---------------------------------------------------------------- storage
    IERC20 public immutable token;
    address public arbiter;
    uint256 public immutable disputeWindow;
    uint256 public constant MAX_PROOF_AGE = 12 hours;
    uint256 public constant CLOCK_SKEW = 2 minutes;
    uint256 public constant EARLY_CHECKIN = 30 minutes;

    mapping(address => Employer) public employers;
    mapping(address => mapping(address => bool)) public isWorkerOf; // employer => worker => linked
    mapping(uint8 => uint256) public minHourlyRate;                // province => tPKR wei / hour
    Site[] public sites;
    Shift[] internal _shifts;
    mapping(uint256 => mapping(bytes32 => bool)) public proofUsed;  // shiftId => site proof => used

    // ---------------------------------------------------------------- events
    event EmployerRegistered(address indexed employer);
    event WorkerAdded(address indexed employer, address indexed worker);
    event SiteAdded(uint256 indexed siteId, address indexed employer, address signer, bytes32 geoHash, uint8 province);
    event Deposited(address indexed employer, uint256 amount);
    event Withdrawn(address indexed employer, uint256 amount);
    event ShiftCreated(uint256 indexed shiftId, address indexed employer, address indexed worker,
        uint256 siteId, uint64 start, uint64 end, uint256 rate, uint256 locked);
    event ShiftCancelled(uint256 indexed shiftId);
    event CheckedIn(uint256 indexed shiftId, address indexed worker, uint64 siteTime, bytes32 geoHash, bool flagged);
    event CheckedOut(uint256 indexed shiftId, address indexed worker, uint64 siteTime, bytes32 geoHash, uint256 payable_, uint64 disputeEnds, bool flagged);
    event Released(uint256 indexed shiftId, address indexed worker, uint256 amount, uint256 refunded);
    event Disputed(uint256 indexed shiftId, address indexed by, bytes32 reasonHash);
    event Resolved(uint256 indexed shiftId, uint256 workerAmount, uint256 employerAmount);
    event MinWageSet(uint8 indexed province, uint256 hourlyRate);
    event ArbiterChanged(address indexed arbiter);

    // ---------------------------------------------------------------- errors
    error AlreadyRegistered();
    error NotEmployer();
    error NotArbiter();
    error NotShiftWorker();
    error NotParty();
    error WorkerNotLinked();
    error WrongSite();
    error BadTimes();
    error BelowMinimumWage(uint256 rate, uint256 minimum);
    error InsufficientUnlocked(uint256 requested, uint256 available);
    error WrongStatus(Status current);
    error BadSiteSignature();
    error ProofExpired();
    error ProofFromFuture();
    error ProofReused();
    error OutsideShiftWindow();
    error WindowOpen(uint64 endsAt);
    error WindowClosed();
    error TooEarlyToCancel();
    error AmountTooHigh();
    error ZeroAmount();
    error SameAsOwner();

    constructor(IERC20 _token, address _arbiter, uint256 _disputeWindow) Ownable(msg.sender) {
        if (_arbiter == msg.sender || _arbiter == address(0)) revert SameAsOwner(); // separation of duties
        token = _token;
        arbiter = _arbiter;
        disputeWindow = _disputeWindow;
    }

    // ---------------------------------------------------------------- modifiers
    modifier onlyEmployer() {
        if (!employers[msg.sender].registered) revert NotEmployer();
        _;
    }

    modifier onlyArbiter() {
        if (msg.sender != arbiter) revert NotArbiter();
        _;
    }

    // ---------------------------------------------------------------- admin (minimal)
    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    function setMinWage(uint8 province, uint256 hourlyRate) external onlyArbiter {
        minHourlyRate[province] = hourlyRate;
        emit MinWageSet(province, hourlyRate);
    }

    function setArbiter(address next) external onlyArbiter {
        if (next == owner() || next == address(0)) revert SameAsOwner();
        arbiter = next;
        emit ArbiterChanged(next);
    }

    // ---------------------------------------------------------------- employer setup
    function registerEmployer() external {
        if (employers[msg.sender].registered) revert AlreadyRegistered();
        employers[msg.sender].registered = true;
        emit EmployerRegistered(msg.sender);
    }

    function addWorker(address worker) external onlyEmployer {
        isWorkerOf[msg.sender][worker] = true;
        emit WorkerAdded(msg.sender, worker);
    }

    function addSite(address siteSigner, bytes32 geoHash, uint8 province) external onlyEmployer returns (uint256 siteId) {
        if (siteSigner == address(0)) revert BadSiteSignature();
        siteId = sites.length;
        sites.push(Site(msg.sender, siteSigner, geoHash, province));
        emit SiteAdded(siteId, msg.sender, siteSigner, geoHash, province);
    }

    // ---------------------------------------------------------------- money in / out
    function deposit(uint256 amount) external onlyEmployer whenNotPaused nonReentrant {
        if (amount == 0) revert ZeroAmount();
        employers[msg.sender].balance += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(msg.sender, amount);
    }

    /// @notice Only the unlocked balance. Locked pay belongs to the shifts.
    function withdraw(uint256 amount) external onlyEmployer nonReentrant {
        Employer storage e = employers[msg.sender];
        if (amount == 0) revert ZeroAmount();
        if (amount > e.balance) revert InsufficientUnlocked(amount, e.balance);
        e.balance -= amount;
        token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ---------------------------------------------------------------- shifts
    function createShift(address worker, uint256 siteId, uint64 start, uint64 end, uint256 rate)
        external
        onlyEmployer
        whenNotPaused
        returns (uint256 shiftId)
    {
        if (!isWorkerOf[msg.sender][worker]) revert WorkerNotLinked();
        if (siteId >= sites.length || sites[siteId].employer != msg.sender) revert WrongSite();
        if (end <= start || end - start > 16 hours) revert BadTimes();
        uint256 minimum = minHourlyRate[sites[siteId].province];
        if (rate < minimum) revert BelowMinimumWage(rate, minimum);

        uint256 pay = (rate * (end - start)) / 1 hours;
        Employer storage e = employers[msg.sender];
        if (pay > e.balance) revert InsufficientUnlocked(pay, e.balance);
        e.balance -= pay;
        e.locked += pay;

        shiftId = _shifts.length;
        Shift storage s = _shifts.push();
        s.employer = msg.sender;
        s.worker = worker;
        s.siteId = uint32(siteId);
        s.start = start;
        s.end = end;
        s.rate = rate;
        s.locked = pay;
        s.status = Status.Scheduled;
        emit ShiftCreated(shiftId, msg.sender, worker, siteId, start, end, rate, pay);
    }

    /// @notice Unlock pay for a shift nobody checked in to. Allowed before the
    /// shift starts, or for a no-show only once an offline check-in proof could
    /// no longer arrive — so an employer can't cancel while a worker's proof is
    /// still queued on a phone without signal.
    function cancelShift(uint256 shiftId) external {
        Shift storage s = _shifts[shiftId];
        if (msg.sender != s.employer) revert NotEmployer();
        if (s.status != Status.Scheduled) revert WrongStatus(s.status);
        if (block.timestamp >= s.start && block.timestamp < s.end + MAX_PROOF_AGE) revert TooEarlyToCancel();
        s.status = Status.Cancelled;
        Employer storage e = employers[s.employer];
        e.locked -= s.locked;
        e.balance += s.locked;
        emit ShiftCancelled(shiftId);
    }

    function checkIn(uint256 shiftId, uint64 siteTime, bytes calldata siteSig, bytes32 geoHash, bool geoOk) external {
        Shift storage s = _shifts[shiftId];
        if (msg.sender != s.worker) revert NotShiftWorker();
        if (s.status != Status.Scheduled) revert WrongStatus(s.status);
        if (siteTime + EARLY_CHECKIN < s.start || siteTime >= s.end) revert OutsideShiftWindow();
        _verifySiteProof(shiftId, s.siteId, siteTime, siteSig);

        s.checkIn = siteTime;
        s.status = Status.CheckedIn;
        if (!geoOk) s.flagged = true;
        emit CheckedIn(shiftId, msg.sender, siteTime, geoHash, !geoOk);
    }

    function checkOut(uint256 shiftId, uint64 siteTime, bytes calldata siteSig, bytes32 geoHash, bool geoOk) external {
        Shift storage s = _shifts[shiftId];
        if (msg.sender != s.worker) revert NotShiftWorker();
        if (s.status != Status.CheckedIn) revert WrongStatus(s.status);
        if (siteTime <= s.checkIn) revert BadTimes();
        _verifySiteProof(shiftId, s.siteId, siteTime, siteSig);
        if (!geoOk) s.flagged = true;
        _close(s, siteTime);
        emit CheckedOut(shiftId, msg.sender, siteTime, geoHash, s.payable_, s.disputeEnds, s.flagged);
    }

    /// @notice A worker checked in but never checked out. Once no offline
    /// check-out proof could still arrive, anyone may close the shift at its
    /// scheduled end. It is flagged so the employer can dispute it.
    function closeWithoutCheckout(uint256 shiftId) external {
        Shift storage s = _shifts[shiftId];
        if (s.status != Status.CheckedIn) revert WrongStatus(s.status);
        if (block.timestamp < s.end + MAX_PROOF_AGE) revert WindowOpen(uint64(s.end + MAX_PROOF_AGE));
        s.flagged = true;
        _close(s, s.end);
        emit CheckedOut(shiftId, s.worker, s.end, bytes32(0), s.payable_, s.disputeEnds, true);
    }

    function _close(Shift storage s, uint64 outTime) private {
        uint64 from = s.checkIn > s.start ? s.checkIn : s.start;
        uint64 to = outTime < s.end ? outTime : s.end;
        uint256 worked = to > from ? to - from : 0;
        uint256 pay = (s.rate * worked) / 1 hours;
        if (pay > s.locked) pay = s.locked;
        s.checkOut = outTime;
        s.payable_ = pay;
        s.disputeEnds = uint64(block.timestamp + disputeWindow);
        s.status = Status.CheckedOut;
    }

    /// @notice Pays the worker once the dispute window has passed. Anyone can
    /// call it — the employer disappearing on payday changes nothing.
    function release(uint256 shiftId) external nonReentrant {
        Shift storage s = _shifts[shiftId];
        if (s.status != Status.CheckedOut) revert WrongStatus(s.status);
        if (block.timestamp < s.disputeEnds) revert WindowOpen(s.disputeEnds);

        s.status = Status.Paid;
        uint256 refund = s.locked - s.payable_;
        Employer storage e = employers[s.employer];
        e.locked -= s.locked;
        e.balance += refund;
        token.safeTransfer(s.worker, s.payable_);
        emit Released(shiftId, s.worker, s.payable_, refund);
    }

    function dispute(uint256 shiftId, bytes32 reasonHash) external {
        Shift storage s = _shifts[shiftId];
        if (msg.sender != s.employer && msg.sender != s.worker) revert NotParty();
        if (s.status != Status.CheckedOut) revert WrongStatus(s.status);
        if (block.timestamp >= s.disputeEnds) revert WindowClosed();
        s.status = Status.Disputed;
        emit Disputed(shiftId, msg.sender, reasonHash);
    }

    /// @notice The arbiter splits the locked amount. The worker's share is paid
    /// out; the rest returns to the employer's unlocked balance.
    function resolve(uint256 shiftId, uint256 workerAmount) external onlyArbiter nonReentrant {
        Shift storage s = _shifts[shiftId];
        if (s.status != Status.Disputed) revert WrongStatus(s.status);
        if (workerAmount > s.locked) revert AmountTooHigh();
        s.status = Status.Resolved;
        s.payable_ = workerAmount;
        Employer storage e = employers[s.employer];
        e.locked -= s.locked;
        e.balance += s.locked - workerAmount;
        if (workerAmount > 0) token.safeTransfer(s.worker, workerAmount);
        emit Resolved(shiftId, workerAmount, s.locked - workerAmount);
    }

    // ---------------------------------------------------------------- site proof
    /// @notice The message a site device signs. Includes chain and contract so a
    /// QR from another deployment or chain can't be replayed here.
    function siteMessage(uint256 siteId, uint64 siteTime) public view returns (bytes32) {
        return keccak256(abi.encode("ShiftProof site", block.chainid, address(this), siteId, siteTime));
    }

    function _verifySiteProof(uint256 shiftId, uint256 siteId, uint64 siteTime, bytes calldata sig) private {
        if (siteTime > block.timestamp + CLOCK_SKEW) revert ProofFromFuture();
        if (block.timestamp > siteTime + MAX_PROOF_AGE) revert ProofExpired();
        bytes32 m = siteMessage(siteId, siteTime);
        (address signer, ECDSA.RecoverError err,) =
            ECDSA.tryRecover(MessageHashUtils.toEthSignedMessageHash(m), sig);
        if (err != ECDSA.RecoverError.NoError || signer != sites[siteId].signer) revert BadSiteSignature();
        if (proofUsed[shiftId][m]) revert ProofReused();
        proofUsed[shiftId][m] = true;
    }

    // ---------------------------------------------------------------- views
    function getShift(uint256 shiftId) external view returns (Shift memory) {
        return _shifts[shiftId];
    }

    function shiftCount() external view returns (uint256) {
        return _shifts.length;
    }

    function siteCount() external view returns (uint256) {
        return sites.length;
    }
}
