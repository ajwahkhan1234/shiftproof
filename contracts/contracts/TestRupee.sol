// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title tPKR — a test rupee, testnet only
/// @notice Mock stablecoin pegged 1:1 to PKR so wages stay in rupees with no
/// oracle or conversion. Anyone may call the faucet, but only once per cooldown,
/// so a single wallet cannot mint without limit. A real deployment swaps this
/// for a real stablecoin.
contract TestRupee is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 250_000 ether; // Rs 250,000
    uint256 public constant FAUCET_COOLDOWN = 1 hours;

    mapping(address => uint256) public lastFaucet;

    error FaucetCooldown(uint256 availableAt);

    event Faucet(address indexed to, uint256 amount);

    constructor() ERC20("ShiftProof Test Rupee", "tPKR") {}

    function faucet() external {
        uint256 next = lastFaucet[msg.sender] + FAUCET_COOLDOWN;
        if (lastFaucet[msg.sender] != 0 && block.timestamp < next) revert FaucetCooldown(next);
        lastFaucet[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
        emit Faucet(msg.sender, FAUCET_AMOUNT);
    }
}
