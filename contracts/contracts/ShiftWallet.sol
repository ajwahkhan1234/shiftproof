// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";

/// @title ShiftWallet — a smart wallet owned by a passkey
/// @notice Each worker and employer gets one. The phone's passkey (P-256, the
/// key behind fingerprint / face unlock) signs every action; anyone may submit
/// the signed action, so ShiftProof's relayer pays the gas and the worker never
/// holds the chain's native coin or sees a seed phrase.
///
/// Browsers without passkey support (some guest phones in party mode) can own a
/// wallet with a local secp256k1 key instead — `keyOwner` is set and the
/// passkey coordinates are zero.
contract ShiftWallet {
    bytes32 public immutable qx;
    bytes32 public immutable qy;
    address public immutable keyOwner;
    uint256 public nonce;

    error BadSignature();
    error CallFailed(bytes reason);

    event Executed(uint256 indexed nonce, address indexed target, bytes4 selector);

    constructor(bytes32 _qx, bytes32 _qy, address _keyOwner) {
        qx = _qx;
        qy = _qy;
        keyOwner = _keyOwner;
    }

    /// @notice The 32 bytes the owner signs for the next call. Binds chain,
    /// wallet, nonce, target and calldata, so a signature can't be replayed on
    /// another chain, another wallet, twice, or for a different call.
    function digest(address target, bytes calldata data) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), nonce, target, keccak256(data)));
    }

    /// @notice Run one call signed by the passkey (WebAuthn assertion).
    function execute(address target, bytes calldata data, WebAuthn.WebAuthnAuth calldata auth)
        external
        returns (bytes memory)
    {
        bytes32 d = digest(target, data);
        if (keyOwner != address(0) || !WebAuthn.verify(abi.encodePacked(d), auth, qx, qy, true)) {
            revert BadSignature();
        }
        return _call(target, data);
    }

    /// @notice Run one call signed by the local key (passkey-less fallback).
    function executeWithKey(address target, bytes calldata data, bytes calldata signature)
        external
        returns (bytes memory)
    {
        bytes32 d = digest(target, data);
        if (keyOwner == address(0)) revert BadSignature();
        address signer = ECDSA.recover(MessageHashUtils.toEthSignedMessageHash(d), signature);
        if (signer != keyOwner) revert BadSignature();
        return _call(target, data);
    }

    function _call(address target, bytes calldata data) private returns (bytes memory result) {
        uint256 n = nonce++;
        bool ok;
        (ok, result) = target.call(data);
        if (!ok) {
            // Bubble the target's own revert so the app can show the real reason.
            assembly ("memory-safe") {
                revert(add(result, 0x20), mload(result))
            }
        }
        emit Executed(n, target, bytes4(data));
    }
}

/// @title WalletFactory — deterministic ShiftWallet deployment
/// @notice The address is known before deployment (CREATE2), so PayPoint can
/// store it next to the account straight away.
contract WalletFactory {
    event WalletCreated(address indexed wallet, bytes32 qx, bytes32 qy, address keyOwner);

    function salt(bytes32 qx, bytes32 qy, address keyOwner) public pure returns (bytes32) {
        return keccak256(abi.encode(qx, qy, keyOwner));
    }

    function walletAddress(bytes32 qx, bytes32 qy, address keyOwner) public view returns (address) {
        bytes memory code = abi.encodePacked(type(ShiftWallet).creationCode, abi.encode(qx, qy, keyOwner));
        return Create2.computeAddress(salt(qx, qy, keyOwner), keccak256(code));
    }

    /// @notice Deploys the wallet, or returns it if it already exists.
    function createWallet(bytes32 qx, bytes32 qy, address keyOwner) external returns (address wallet) {
        require((qx != 0 && qy != 0) != (keyOwner != address(0)), "one owner type");
        wallet = walletAddress(qx, qy, keyOwner);
        if (wallet.code.length > 0) return wallet;
        wallet = address(new ShiftWallet{salt: salt(qx, qy, keyOwner)}(qx, qy, keyOwner));
        emit WalletCreated(wallet, qx, qy, keyOwner);
    }
}
