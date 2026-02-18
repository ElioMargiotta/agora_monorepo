// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint64, externalEuint64, ebool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";

import {IConfidentialVault} from "./IConfidentialVault.sol";
import {IConfidentialVaultEvents} from "./IConfidentialVaultEvents.sol";

/// @title ConfidentialVault
/// @author Agora
/// @notice Privacy-preserving vault — conceptually ERC-4626 with fully encrypted amounts.
///
/// The vault itself IS the share token (extends ERC-7984). Depositing cAssets mints encrypted
/// shares; redeeming burns shares and returns cAssets. All amounts stay encrypted end-to-end.
///
/// Architecture:
///   • Underlying asset: a confidential ERC-7984 token (e.g. cUSDT via {CUSDTWrapper}).
///   • Share token: THIS contract (ERC-7984 balances represent shares).
///   • Exchange rate: dynamic, updated by keeper after yield. Initial 1:1 (RATE_SCALE).
///     Conversions: deposit shares = assets × RATE_SCALE / rate
///                  redeem  assets = shares × rate / RATE_SCALE
///   • Operator model: inherited from ERC-7984 — time-bounded, no amount cap.
///   • TransferAndCall: implements {IERC7984Receiver} so users can deposit via
///     `asset.confidentialTransferAndCall(vault, amount, proof, abi.encode(receiver))`.
///
/// Deposit flow (explicit):
///   1. User sets vault as operator on cAsset: `cUSDT.setOperator(vault, until)`.
///   2. User calls `vault.confidentialDeposit(encryptedAssets, proof, receiver)`.
///   3. Vault pulls cAssets via `asset.confidentialTransferFrom`, mints shares.
///
/// Deposit flow (transferAndCall):
///   1. User calls `cUSDT.confidentialTransferAndCall(vault, amount, proof, data)`.
///   2. Vault's `onConfidentialTransferReceived` callback auto-mints shares.
///
/// Redeem flow:
///   1. (Optional) Owner sets redeemer as operator: `vault.setOperator(redeemer, until)`.
///   2. Caller calls `vault.confidentialRedeem(encryptedShares, proof, receiver, owner)`.
///   3. Vault burns shares, transfers cAssets to receiver.
contract ConfidentialVault is ERC7984, ZamaEthereumConfig, IERC7984Receiver, IConfidentialVault {
    // ═══════════════════════════════════════════════════════════════════
    //                           STORAGE
    // ═══════════════════════════════════════════════════════════════════

    /// @dev The confidential asset token (e.g. cUSDT wrapper).
    IERC7984 private immutable _asset;

    /// @dev Exchange rate: assets-per-share scaled by RATE_SCALE (6 decimals).
    ///      E.g. 1_050_000 means 1 share = 1.05 cAssets.
    uint256 private _exchangeRate;

    /// @dev Keeper address — authorized to update the exchange rate.
    address private _keeper;

    /// @notice Scaling factor for the exchange rate (1e6 = 1:1).
    uint256 public constant RATE_SCALE = 1_000_000;

    // ═══════════════════════════════════════════════════════════════════
    //                         CONSTRUCTOR
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Deploys the vault with the given confidential asset and share token metadata.
    /// @param asset_       The ERC-7984 confidential asset (e.g. CUSDTWrapper address).
    /// @param name_        Share token name (e.g. "Agora Vault Share").
    /// @param symbol_      Share token symbol (e.g. "avUSDT").
    /// @param contractURI_ Optional ERC-7572 metadata URI for the share token.
    constructor(
        IERC7984 asset_,
        string memory name_,
        string memory symbol_,
        string memory contractURI_
    ) ERC7984(name_, symbol_, contractURI_) {
        _asset = asset_;
        _exchangeRate = RATE_SCALE; // 1_000_000 = 1:1
        _keeper = msg.sender;
    }

    // ═══════════════════════════════════════════════════════════════════
    //                        VIEW FUNCTIONS
    // ═══════════════════════════════════════════════════════════════════

    /// @inheritdoc IConfidentialVault
    function asset() external view override returns (address) {
        return address(_asset);
    }

    /// @inheritdoc IConfidentialVault
    function exchangeRate() external view override returns (uint256) {
        return _exchangeRate;
    }

    /// @inheritdoc IConfidentialVault
    function confidentialTotalAssets() external view override returns (euint64) {
        return _asset.confidentialBalanceOf(address(this));
    }

    /// @inheritdoc IConfidentialVault
    function confidentialShareBalanceOf(address account) external view override returns (euint64) {
        return confidentialBalanceOf(account);
    }

    /// @inheritdoc IConfidentialVault
    function keeper() external view override returns (address) {
        return _keeper;
    }

    /// @inheritdoc IConfidentialVault
    function updateExchangeRate(uint256 newRate) external override {
        require(msg.sender == _keeper, ConfidentialVaultUnauthorizedKeeper(msg.sender));
        require(newRate >= RATE_SCALE, "rate < 1:1");
        uint256 oldRate = _exchangeRate;
        _exchangeRate = newRate;
        emit ExchangeRateUpdated(oldRate, newRate);
    }

    /// @inheritdoc IConfidentialVault
    function authorizeKeeperOnAsset() external override {
        require(msg.sender == _keeper, ConfidentialVaultUnauthorizedKeeper(msg.sender));
        // Grant keeper operator on the cAsset token so it can call unwrap(vault, keeper, amount)
        _asset.setOperator(_keeper, type(uint48).max);
    }

    // ═══════════════════════════════════════════════════════════════════
    //                           DEPOSIT
    // ═══════════════════════════════════════════════════════════════════

    /// @inheritdoc IConfidentialVault
    function confidentialDeposit(
        externalEuint64 encryptedAssets,
        bytes calldata inputProof,
        address receiver
    ) external override returns (euint64 shares) {
        require(receiver != address(0), ConfidentialVaultInvalidReceiver(address(0)));

        // Verify the encrypted input — gives this contract ACL on the handle
        euint64 assets = FHE.fromExternal(encryptedAssets, inputProof);

        // Grant the asset token contract ACL so it can operate on the handle
        FHE.allow(assets, address(_asset));

        // Pull cAssets from caller (caller must have set vault as operator on asset token)
        euint64 transferred = _asset.confidentialTransferFrom(msg.sender, address(this), assets);

        // Convert assets → shares: shares = assets × RATE_SCALE / rate
        euint64 shareCount = FHE.div(FHE.mul(transferred, uint64(RATE_SCALE)), uint64(_exchangeRate));
        FHE.allowThis(shareCount);
        shares = _mint(receiver, shareCount);

        // Grant ACL to relevant parties
        FHE.allow(shares, msg.sender);
        FHE.allow(shares, receiver);

        emit ConfidentialDeposit(msg.sender, receiver, transferred, shares);
    }

    /// @inheritdoc IConfidentialVault
    function confidentialDeposit(
        euint64 assets,
        address receiver
    ) external override returns (euint64 shares) {
        require(receiver != address(0), ConfidentialVaultInvalidReceiver(address(0)));
        require(
            FHE.isAllowed(assets, msg.sender),
            ConfidentialVaultUnauthorizedHandle(assets, msg.sender)
        );

        // Grant the asset token contract ACL so it can operate on the handle
        FHE.allow(assets, address(_asset));

        // Pull cAssets from caller
        euint64 transferred = _asset.confidentialTransferFrom(msg.sender, address(this), assets);

        // Convert assets → shares: shares = assets × RATE_SCALE / rate
        euint64 shareCount = FHE.div(FHE.mul(transferred, uint64(RATE_SCALE)), uint64(_exchangeRate));
        FHE.allowThis(shareCount);
        shares = _mint(receiver, shareCount);

        // Grant ACL to relevant parties
        FHE.allow(shares, msg.sender);
        FHE.allow(shares, receiver);

        emit ConfidentialDeposit(msg.sender, receiver, transferred, shares);
    }

    // ═══════════════════════════════════════════════════════════════════
    //                           REDEEM
    // ═══════════════════════════════════════════════════════════════════

    /// @inheritdoc IConfidentialVault
    function confidentialRedeem(
        externalEuint64 encryptedShares,
        bytes calldata inputProof,
        address receiver,
        address owner
    ) external override returns (euint64 assets) {
        require(receiver != address(0), ConfidentialVaultInvalidReceiver(address(0)));

        // Operator check: only owner or an approved operator can redeem
        if (msg.sender != owner) {
            require(
                isOperator(owner, msg.sender),
                ConfidentialVaultUnauthorizedOperator(owner, msg.sender)
            );
        }

        // Verify the encrypted input
        euint64 shares = FHE.fromExternal(encryptedShares, inputProof);

        // Burn shares from owner
        euint64 burntShares = _burn(owner, shares);

        // Convert shares → assets: assets = shares × rate / RATE_SCALE
        euint64 assetsToTransfer = FHE.div(FHE.mul(burntShares, uint64(_exchangeRate)), uint64(RATE_SCALE));
        FHE.allowThis(assetsToTransfer);

        // Grant the asset token contract ACL so it can operate on the handle
        FHE.allow(assetsToTransfer, address(_asset));

        // Transfer cAssets to receiver
        assets = _asset.confidentialTransfer(receiver, assetsToTransfer);

        // Grant ACL to relevant parties
        FHE.allow(assets, msg.sender);
        FHE.allow(assets, receiver);
        if (owner != msg.sender && owner != receiver) {
            FHE.allow(assets, owner);
        }

        emit ConfidentialRedeem(msg.sender, receiver, owner, assets, burntShares);
    }

    /// @inheritdoc IConfidentialVault
    function confidentialRedeem(
        euint64 shares,
        address receiver,
        address owner
    ) external override returns (euint64 assets) {
        require(receiver != address(0), ConfidentialVaultInvalidReceiver(address(0)));
        require(
            FHE.isAllowed(shares, msg.sender),
            ConfidentialVaultUnauthorizedHandle(shares, msg.sender)
        );

        // Operator check
        if (msg.sender != owner) {
            require(
                isOperator(owner, msg.sender),
                ConfidentialVaultUnauthorizedOperator(owner, msg.sender)
            );
        }

        // Burn shares from owner
        euint64 burntShares = _burn(owner, shares);

        // Convert shares → assets: assets = shares × rate / RATE_SCALE
        euint64 assetsToTransfer = FHE.div(FHE.mul(burntShares, uint64(_exchangeRate)), uint64(RATE_SCALE));
        FHE.allowThis(assetsToTransfer);

        // Grant the asset token contract ACL so it can operate on the handle
        FHE.allow(assetsToTransfer, address(_asset));

        // Transfer cAssets to receiver
        assets = _asset.confidentialTransfer(receiver, assetsToTransfer);

        // Grant ACL to relevant parties
        FHE.allow(assets, msg.sender);
        FHE.allow(assets, receiver);
        if (owner != msg.sender && owner != receiver) {
            FHE.allow(assets, owner);
        }

        emit ConfidentialRedeem(msg.sender, receiver, owner, assets, burntShares);
    }

    // ═══════════════════════════════════════════════════════════════════
    //                    IERC7984Receiver CALLBACK
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Called by the asset token when cAssets are sent via `confidentialTransferAndCall`.
    /// @dev Auto-mints shares to the receiver encoded in `data`, or to `from` if no receiver specified.
    ///      Reverts if the caller is not the expected asset token.
    /// @param from   The address that sent the cAssets.
    /// @param amount The encrypted amount of cAssets received (ACL-allowed for this contract).
    /// @param data   Optional: `abi.encode(address receiver)`. If empty or < 20 bytes, `from` is used.
    /// @return An encrypted boolean — always true (transfer accepted).
    function onConfidentialTransferReceived(
        address /* operator */,
        address from,
        euint64 amount,
        bytes calldata data
    ) external override returns (ebool) {
        require(msg.sender == address(_asset), ConfidentialVaultUnauthorizedAsset(msg.sender));

        // Decode receiver from data, or default to sender
        address receiver = data.length >= 20 ? abi.decode(data, (address)) : from;
        require(receiver != address(0), ConfidentialVaultInvalidReceiver(address(0)));

        // Convert assets → shares using exchange rate
        euint64 shareCount = FHE.div(FHE.mul(amount, uint64(RATE_SCALE)), uint64(_exchangeRate));
        FHE.allowThis(shareCount);
        euint64 shares = _mint(receiver, shareCount);

        // Grant ACL to relevant parties
        FHE.allow(shares, from);
        FHE.allow(shares, receiver);

        emit ConfidentialDeposit(from, receiver, amount, shares);

        // Grant the asset token (caller) ACL on the returned ebool so it can use it in FHE.select
        ebool accepted = FHE.asEbool(true);
        FHE.allow(accepted, msg.sender);
        return accepted;
    }
}
