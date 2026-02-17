// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title CUSDTWrapper
/// @author Agora
/// @notice Wraps a public ERC-20 USDT (MockUSDT) into a confidential ERC-7984 token (cUSDT).
///
/// Inherits:
///   • ERC7984ERC20Wrapper — wrap / unwrap / finalizeUnwrap logic, IERC1363Receiver callback.
///   • ZamaEthereumConfig  — configures the Zama FHE coprocessor for the target network.
///
/// Usage:
///   1. User approves this wrapper for their MockUSDT tokens.
///   2. User calls `wrap(to, amount)` → receives confidential cUSDT (encrypted balance).
///   3. To unwrap: `unwrap(from, to, amount)` → creates a decryption request.
///      Then `finalizeUnwrap(burntAmount, cleartext, proof)` sends underlying tokens.
///
/// Since MockUSDT already has 6 decimals and ERC-7984 defaults to 6, the rate is 1:1.
contract CUSDTWrapper is ERC7984ERC20Wrapper, ZamaEthereumConfig {
    /// @notice Deploys the cUSDT wrapper around the given underlying ERC-20.
    /// @param underlying_ The address of the public ERC-20 to wrap (e.g. MockUSDT).
    constructor(
        IERC20 underlying_
    )
        ERC7984("Confidential USDT", "cUSDT", "")
        ERC7984ERC20Wrapper(underlying_)
    {}
}
