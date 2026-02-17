// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title Mock USDT Contract
/// @author Agora
/// @notice Mock implementation of ERC-20 USDT for testing purposes.
///         Uses 6 decimals to match real USDT and the ERC-7984 default.
contract MockUSDT is ERC20 {
    /// @notice Initializes the token with name "Mock USDT" and symbol "mUSDT".
    constructor() ERC20("Mock USDT", "mUSDT") {}

    /// @notice Returns 6 decimals (matching real USDT and ERC-7984 default).
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mints tokens to an address (unrestricted — for testing only).
    /// @param to     The address to mint tokens to.
    /// @param amount The amount of tokens to mint (in 6-decimal units).
    function mint(address to, uint256 amount) public {
        _mint(to, amount);
    }
}
