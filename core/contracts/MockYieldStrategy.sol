// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @dev Minimal interface to call MockUSDT.mint (unrestricted).
interface IMockMintable {
    function mint(address to, uint256 amount) external;
}

/// @title MockYieldStrategy
/// @author Agora
/// @notice Mock yield strategy for testing.
///
/// Simulates a simple yield farm on USDT:
///   1. Caller sends USDT into the strategy.
///   2. Strategy applies a configurable yield multiplier (e.g. 1.05× for 5% daily).
///   3. The profit is created via `MockUSDT.mint` (unrestricted mint).
///   4. Total (principal + profit) is returned to the caller.
///
/// ⚠️  This is a **mock** — the profit is minted out of thin air.
///     In production, yield would come from lending, staking, LP fees, etc.
contract MockYieldStrategy {
    using SafeERC20 for IERC20;

    // ═══════════════════════════════════════════════════════════════════
    //                           STORAGE
    // ═══════════════════════════════════════════════════════════════════

    /// @notice The USDT token this strategy operates on.
    IERC20 public immutable usdt;

    /// @notice Yield multiplier in basis points (10 000 = 1×, 10 100 = 1.01×).
    uint256 public immutable yieldBps;

    /// @dev Basis-point denominator.
    uint256 public constant BPS_DENOMINATOR = 10_000;

    // ═══════════════════════════════════════════════════════════════════
    //                           EVENTS
    // ═══════════════════════════════════════════════════════════════════

    event YieldExecuted(address indexed caller, uint256 principal, uint256 profit, uint256 total);

    // ═══════════════════════════════════════════════════════════════════
    //                         CONSTRUCTOR
    // ═══════════════════════════════════════════════════════════════════

    /// @param usdt_     Address of the MockUSDT token.
    /// @param yieldBps_ Yield multiplier in bps (e.g. 10_100 for 1.01×).
    constructor(IERC20 usdt_, uint256 yieldBps_) {
        require(yieldBps_ >= BPS_DENOMINATOR, "yield < 1x");
        usdt = usdt_;
        yieldBps = yieldBps_;
    }

    // ═══════════════════════════════════════════════════════════════════
    //                        CORE LOGIC
    // ═══════════════════════════════════════════════════════════════════

    /// @notice Execute the mock yield strategy.
    /// @dev Caller must have approved this contract for at least `amount` USDT.
    /// @param amount  The USDT principal to apply yield on.
    /// @return total  The USDT returned to the caller (principal × yieldBps / 10 000).
    function executeYield(uint256 amount) external returns (uint256 total) {
        require(amount > 0, "amount=0");

        // 1. Pull principal from caller
        usdt.safeTransferFrom(msg.sender, address(this), amount);

        // 2. Calculate yield
        total = (amount * yieldBps) / BPS_DENOMINATOR;
        uint256 profit = total - amount;

        // 3. Mint the profit (MockUSDT.mint is unrestricted)
        if (profit > 0) {
            IMockMintable(address(usdt)).mint(address(this), profit);
        }

        // 4. Return principal + profit to caller
        usdt.safeTransfer(msg.sender, total);

        emit YieldExecuted(msg.sender, amount, profit, total);
    }
}
