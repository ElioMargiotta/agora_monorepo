// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";

/// @title IConfidentialVaultEvents
/// @author Agora
/// @notice Events emitted by the ConfidentialVault. All amounts are encrypted — no plaintext leaks.
interface IConfidentialVaultEvents {
    /// @notice Emitted when a user deposits confidential assets into the vault.
    /// @param sender   The address that initiated the deposit (transferred cAssets in).
    /// @param receiver The address that received the minted vault shares.
    /// @param assets   Encrypted handle for the amount of cAssets deposited.
    /// @param shares   Encrypted handle for the amount of vault shares minted.
    event ConfidentialDeposit(
        address indexed sender,
        address indexed receiver,
        euint64 assets,
        euint64 shares
    );

    /// @notice Emitted when a user redeems vault shares for confidential assets.
    /// @param sender   The address that initiated the redemption.
    /// @param receiver The address that received the cAssets.
    /// @param owner    The address whose shares were burned (may differ from sender if operator).
    /// @param assets   Encrypted handle for the amount of cAssets returned.
    /// @param shares   Encrypted handle for the amount of vault shares burned.
    event ConfidentialRedeem(
        address indexed sender,
        address indexed receiver,
        address indexed owner,
        euint64 assets,
        euint64 shares
    );

    /// @notice Emitted when the keeper updates the exchange rate.
    /// @param oldRate The previous exchange rate (scaled by RATE_SCALE).
    /// @param newRate The new exchange rate (scaled by RATE_SCALE).
    event ExchangeRateUpdated(uint256 oldRate, uint256 newRate);
}
