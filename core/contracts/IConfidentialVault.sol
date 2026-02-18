// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IConfidentialVaultEvents} from "./IConfidentialVaultEvents.sol";

/// @title IConfidentialVault
/// @author Agora
/// @notice Privacy-preserving vault interface — conceptually ERC-4626 with FHE-encrypted amounts.
///
/// Design principles (from OpenZeppelin Confidential Contracts / ERC-7984):
///   • All user-facing amounts are `euint64` ciphertext handles — nothing public.
///   • Two overloads per mutating function: one accepts `externalEuint64 + inputProof`
///     (fresh encrypted input from the user), the other accepts a bare `euint64`
///     (an already-ACL-allowed handle, e.g. from a prior transfer event).
///   • Operator delegation follows ERC-7984 pattern: time-bounded via `setOperator(address, uint48)`.
///     These functions (setOperator, isOperator, decimals, requestDiscloseEncryptedAmount,
///     discloseEncryptedAmount) are inherited from the ERC7984 base contract and are NOT
///     redeclared here. See {IERC7984} for their signatures.
///   • On insufficient balance the FHE layer silently transfers 0 (no revert) —
///     the caller learns the outcome only through the returned encrypted handle.
///   • MVP exchange rate is 1:1 (shares == assets). A future `exchangeRate` field
///     allows FHE multiplication for yield accrual; FHE division is NOT possible.
///   • Deposits can also happen via `confidentialTransferAndCall` on the asset token,
///     where the vault implements {IERC7984Receiver} to auto-mint shares.
interface IConfidentialVault is IConfidentialVaultEvents {

    // ═══════════════════════════════════════════════════════════════════
    //                             ERRORS
    // ═══════════════════════════════════════════════════════════════════

    /// @dev The `receiver` address is invalid (e.g. address(0)).
    error ConfidentialVaultInvalidReceiver(address receiver);

    /// @dev The `sender` address is invalid (e.g. address(0) on redeem).
    error ConfidentialVaultInvalidSender(address sender);

    /// @dev `spender` is not authorized to operate on behalf of `owner`.
    error ConfidentialVaultUnauthorizedOperator(address owner, address spender);

    /// @dev The caller is not ACL-allowed for the provided encrypted amount handle.
    error ConfidentialVaultUnauthorizedHandle(euint64 handle, address caller);

    /// @dev The vault has been paused by admin (optional, for emergency).
    error ConfidentialVaultPaused();

    /// @dev The caller is not the expected asset token contract.
    error ConfidentialVaultUnauthorizedAsset(address caller);

    /// @dev The caller is not the authorized keeper.
    error ConfidentialVaultUnauthorizedKeeper(address caller);

    // ═══════════════════════════════════════════════════════════════════
    //                          ASSET INFO
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Address of the confidential asset token (e.g. cUSDT — an ERC7984ERC20Wrapper).
    /// @return The asset token address (implements IERC7984).
    function asset() external view returns (address);

    // ═══════════════════════════════════════════════════════════════════
    //                     ENCRYPTED ACCOUNTING
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Encrypted total assets currently held by the vault.
    /// @dev This is the vault's own `confidentialBalanceOf` on the asset token.
    ///      Only parties with FHE ACL access can decrypt the handle.
    /// @return Encrypted handle representing total deposited cAssets.
    function confidentialTotalAssets() external view returns (euint64);

    /// @notice Encrypted share balance of `account`.
    /// @dev Equivalent to ERC-4626 `balanceOf` but encrypted.
    ///      The returned handle is ACL-allowed for `account` and `address(this)`.
    /// @param account The holder address.
    /// @return Encrypted handle for the share balance.
    function confidentialShareBalanceOf(address account) external view returns (euint64);

    // ═══════════════════════════════════════════════════════════════════
    //                     CONVERSION (public rate)
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Current exchange rate: assets per share, scaled by RATE_SCALE (1e6).
    /// @dev When the vault earns yield the keeper calls `updateExchangeRate`.
    ///      Deposit: shares = assets × RATE_SCALE / rate
    ///      Redeem:  assets = shares × rate / RATE_SCALE
    ///      Initial value: 1_000_000 (1:1).
    /// @return The exchange rate scaled by 1e6.
    function exchangeRate() external view returns (uint256);

    /// @notice The authorized keeper that can update the exchange rate.
    function keeper() external view returns (address);

    /// @notice Update the exchange rate after yield accrual (keeper only).
    /// @param newRate The new exchange rate scaled by RATE_SCALE.
    function updateExchangeRate(uint256 newRate) external;

    /// @notice Grant the keeper operator rights on the underlying cAsset token (keeper only).
    /// @dev This lets the keeper call `cAsset.unwrap(vault, keeper, amount)` to extract
    ///      vault holdings for yield strategy execution.
    function authorizeKeeperOnAsset() external;

    // ═══════════════════════════════════════════════════════════════════
    //                           DEPOSIT
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Deposit confidential assets (with input proof) and mint shares to `receiver`.
    ///
    /// @dev Flow:
    ///   1. Caller must have set this vault as operator on the asset token
    ///      (`asset.setOperator(vault, until)`).
    ///   2. Vault calls `asset.confidentialTransferFrom(msg.sender, address(this), amount)`.
    ///   3. Vault mints `shares = amount` (1:1 at MVP rate) to `receiver`.
    ///   4. Emits {ConfidentialDeposit}.
    ///
    /// Alternative: caller may use `asset.confidentialTransferAndCall(vault, amount, proof, data)`
    /// where `data = abi.encode(receiver)`. The vault's {IERC7984Receiver} callback auto-mints shares.
    ///
    /// @param encryptedAssets  Fresh encrypted input from the user (ciphertext + proof).
    /// @param inputProof       The FHE input proof for `encryptedAssets`.
    /// @param receiver         Address to receive the minted shares.
    /// @return shares          Encrypted handle for the amount of shares actually minted.
    ///                         ACL-allowed for `msg.sender` and `receiver`.
    function confidentialDeposit(
        externalEuint64 encryptedAssets,
        bytes calldata inputProof,
        address receiver
    ) external returns (euint64 shares);

    /// @notice Deposit using an already-ACL-allowed encrypted handle.
    /// @dev Same as above but skips the input-proof step. Caller *must* be ACL-allowed
    ///      for `assets` — otherwise reverts with {ConfidentialVaultUnauthorizedHandle}.
    ///      The vault must also have ACL access to the handle. See {IERC7984-confidentialTransferFrom}.
    /// @param assets   An already-allowed euint64 handle (e.g. from a transfer event).
    /// @param receiver Address to receive the minted shares.
    /// @return shares  Encrypted handle for the amount of shares actually minted.
    function confidentialDeposit(
        euint64 assets,
        address receiver
    ) external returns (euint64 shares);

    // ═══════════════════════════════════════════════════════════════════
    //                           REDEEM
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Burn encrypted shares (with input proof) from `owner` and send cAssets to `receiver`.
    ///
    /// @dev Flow:
    ///   1. If `msg.sender != owner`, caller must be an operator for `owner`
    ///      (`isOperator(owner, msg.sender) == true` on the vault).
    ///   2. Vault burns shares via internal `_burn(owner, shares)`.
    ///   3. Vault transfers cAssets 1:1 to `receiver` via `asset.confidentialTransfer`.
    ///   4. Emits {ConfidentialRedeem}.
    ///
    /// @param encryptedShares  Fresh encrypted input from the user.
    /// @param inputProof       The FHE input proof for `encryptedShares`.
    /// @param receiver         Address to receive the cAssets.
    /// @param owner            Address whose shares are burned.
    /// @return assets          Encrypted handle for the cAsset amount actually sent.
    ///                         ACL-allowed for `msg.sender`, `receiver`, and `owner`.
    function confidentialRedeem(
        externalEuint64 encryptedShares,
        bytes calldata inputProof,
        address receiver,
        address owner
    ) external returns (euint64 assets);

    /// @notice Redeem using an already-ACL-allowed encrypted handle.
    /// @dev Same as above but skips the input-proof step. Caller *must* be ACL-allowed
    ///      for `shares` — otherwise reverts with {ConfidentialVaultUnauthorizedHandle}.
    /// @param shares   An already-allowed euint64 handle.
    /// @param receiver Address to receive the cAssets.
    /// @param owner    Address whose shares are burned.
    /// @return assets  Encrypted handle for the cAsset amount actually sent.
    function confidentialRedeem(
        euint64 shares,
        address receiver,
        address owner
    ) external returns (euint64 assets);
}

