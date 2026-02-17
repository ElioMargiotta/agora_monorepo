# ConfidentialVault — Architecture & Design Document

> Privacy-preserving vault using OpenZeppelin Confidential Contracts (ERC-7984).  
> Conceptually similar to ERC-4626 but with FHE-encrypted amounts.

---

## Table of Contents

1. [Research — OZ Confidential Contracts](#1-research--oz-confidential-contracts)
2. [Architecture Decision](#2-architecture-decision)
3. [Contract Diagram](#3-contract-diagram)
4. [Interface — IConfidentialVault](#4-interface--iconfidentialvault)
5. [User Flows & Privacy Analysis](#5-user-flows--privacy-analysis)
6. [Implementation Notes](#6-implementation-notes)
7. [Open Questions & Future Work](#7-open-questions--future-work)
8. [Implementation Status — MVP Complete](#8-implementation-status--mvp-complete-)
9. [Testing & Demo](#9-testing--demo)

---

## 1. Research — OZ Confidential Contracts

### File References (openzeppelin-confidential-contracts repo)

| Concept | Path in repo |
|---|---|
| **IERC7984 interface** | `contracts/interfaces/IERC7984.sol` |
| **ERC7984 implementation** | `contracts/token/ERC7984/ERC7984.sol` |
| **IERC7984ERC20Wrapper interface** | `contracts/interfaces/IERC7984ERC20Wrapper.sol` |
| **ERC7984ERC20Wrapper** | `contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol` |
| **ERC7984ERC20WrapperMock** | `contracts/mocks/token/ERC7984ERC20WrapperMock.sol` |
| **Disclose / request-disclose flow** | `ERC7984.sol` L201–234 (`requestDiscloseEncryptedAmount` + `discloseEncryptedAmount`) |
| **Unwrap 2-step flow** | `ERC7984ERC20Wrapper.sol` L93–130 (`unwrap` → `_unwrap` → `finalizeUnwrap`) |
| **Access control (operator)** | `ERC7984.sol` L104–112 (`isOperator` / `setOperator` with time-bounded `uint48 until`) |
| **Access control (role-based, RWA)** | `contracts/token/ERC7984/extensions/ERC7984Rwa.sol` (OZ `AccessControl`, `onlyAgent`) |
| **FHE ACL pattern** | Throughout — `FHE.allowThis()`, `FHE.allow(handle, address)`, `FHE.allowTransient()` |
| **ERC7984 tests** | `test/token/ERC7984/ERC7984.test.ts` |
| **ERC20Wrapper tests** | `test/token/ERC7984/extensions/ERC7984ERC20Wrapper.test.ts` |
| **SwapERC7984ToERC20** | `contracts/mocks/docs/SwapERC7984ToERC20.sol` (disclose + finalize pattern) |
| **VestingWalletConfidential** | `contracts/finance/VestingWalletConfidential.sol` (finance example) |
| **FHESafeMath** | `contracts/utils/FHESafeMath.sol` |

### Key Takeaways

- **ERC7984** is a ground-up confidential fungible token. All balances/transfers are `euint64` ciphertext handles. Not ERC-20 compatible.
- **ERC7984ERC20Wrapper** bridges public ERC-20 ↔ confidential ERC-7984 via `wrap()` (public→confidential, synchronous) and `unwrap()` → `finalizeUnwrap()` (confidential→public, 2-step with decryption proof).
- **Operator model**: time-bounded delegation via `setOperator(address, uint48 until)`. No allowance amounts — an operator can move *any* amount until expiry. This replaces ERC-20 `approve`.
- **Disclose flow**: any handle holder can call `requestDiscloseEncryptedAmount(euint64)` → off-chain decryption → `discloseEncryptedAmount(euint64, uint64, bytes proof)` to publicly reveal a value. Emits `AmountDisclosed`.
- **FHE ACL discipline**: every new `euint64` must call `FHE.allowThis(handle)` + `FHE.allow(handle, user)`. Transient allowances exist for within-tx use.
- **FHE math constraints**: addition, subtraction, comparison, select are supported. **Division of two encrypted values is NOT possible.** Multiplication by encrypted is OK.

---

## 2. Architecture Decision

### ✅ Option A — New `IConfidentialVault` with encrypted amounts

**ERC-4626 cannot be used directly** because its `deposit(uint256)` / `withdraw(uint256)` signatures expose amounts on-chain. ERC-7984 primitives provide everything needed:

1. **Encrypted balances** — `euint64` for share accounting
2. **Operator delegation** — `setOperator(address, uint48)` lets the vault act on behalf of users
3. **2-step unwrap** — already battle-tested in `ERC7984ERC20Wrapper`
4. **Transfer-and-call** — `confidentialTransferAndCall` enables atomic deposit

### 1:1 MVP Share Ratio

In classic ERC-4626, `convertToShares(assets)` requires division — **impossible in FHE** (cannot divide two encrypted values). The MVP uses a **1:1 share-to-asset ratio** (1 cUSDT deposited = 1 vault share minted).

This is safe because the vault holds no yield strategy yet. When yield is added later, a **public `exchangeRate`** maintained by a keeper can be multiplied in FHE (`FHE.mul(shares, FHE.asEuint64(rate))`).

---

## 3. Contract Diagram

```
┌──────────────────────────────────────────────────────────────────────┐
│                         User (EOA / Smart Wallet)                    │
│                                                                      │
│  1. approve(cUSDT, vault)  or  setOperator(vault, until)            │
│  2. confidentialDeposit(encryptedAssets, inputProof, receiver)       │
│  3. confidentialRedeem(encryptedShares, inputProof, receiver, owner) │
└───────┬──────────────────────────────────────────┬───────────────────┘
        │                                          │
        ▼                                          ▼
┌───────────────────┐                  ┌──────────────────────────────┐
│   MockUSDT (ERC20)│──── wrap() ────▶│  cUSDT                       │
│   (public token)  │◀── finalize ───│  ERC7984ERC20Wrapper          │
│                   │   Unwrap()      │  (Confidential asset token)   │
└───────────────────┘                  │                              │
                                       │  • wrap(to, amount)          │
                                       │  • unwrap(from,to,eAmt,proof)│
                                       │  • finalizeUnwrap(...)       │
                                       └──────────────┬───────────────┘
                                                      │
                         confidentialTransfer / From   │
                                                      ▼
                                       ┌──────────────────────────────┐
                                       │  ConfidentialVault            │
                                       │  extends ERC7984 (= shares)  │
                                       │  implements IConfidentialVault│
                                       │                              │
                                       │  STATE:                      │
                                       │  • asset: cUSDT (IERC7984)   │
                                       │  • shares: self (ERC7984)    │
                                       │  • totalAssets (euint64)     │
                                       │                              │
                                       │  DEPOSIT FLOW:               │
                                       │  user ──cUSDT──▶ vault       │
                                       │  vault mints shares to user  │
                                       │                              │
                                       │  REDEEM FLOW:                │
                                       │  user burns shares           │
                                       │  vault ──cUSDT──▶ user       │
                                       │                              │
                                       │  ADMIN / VIEW:               │
                                       │  • confidentialTotalAssets()  │
                                       │  • confidentialBalanceOf()   │
                                       │  • requestDiscloseShares()   │
                                       └──────────────────────────────┘
```

### Contracts to Implement

| Contract | Role |
|---|---|
| `MockUSDT` | Standard ERC-20 mock (already exists in repo as `MockUSDC`) |
| `cUSDT` | `ERC7984ERC20Wrapper` wrapping MockUSDT → confidential token |
| `IConfidentialVault` | New interface defining encrypted deposit/redeem |
| `ConfidentialVault` | Core vault — extends `ERC7984` (is its own share token) + implements `IConfidentialVault` |

---

## 4. Interface — IConfidentialVault

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

interface IConfidentialVault {

    // ──────────────────── Events ────────────────────

    event ConfidentialDeposit(
        address indexed sender,
        address indexed receiver,
        euint64 indexed assets,
        euint64 shares
    );

    event ConfidentialRedeem(
        address indexed sender,
        address indexed receiver,
        address indexed owner,
        euint64 assets,
        euint64 shares
    );

    // ──────────────────── View ────────────────────

    /// @dev The confidential asset token (cUSDT wrapper).
    function asset() external view returns (IERC7984);

    /// @dev Encrypted total assets held by the vault.
    function confidentialTotalAssets() external view returns (euint64);

    /// @dev Encrypted share balance of `account` (inherited from ERC7984).
    function confidentialShareBalanceOf(address account) external view returns (euint64);

    // ──────────────────── Deposit ────────────────────

    /// @dev Deposit encrypted cUSDT (with input proof) and mint shares to `receiver`.
    function confidentialDeposit(
        externalEuint64 encryptedAssets,
        bytes calldata inputProof,
        address receiver
    ) external returns (euint64 shares);

    /// @dev Deposit using an already-ACL-allowed euint64 handle.
    function confidentialDeposit(
        euint64 assets,
        address receiver
    ) external returns (euint64 shares);

    // ──────────────────── Redeem ────────────────────

    /// @dev Burn encrypted shares (with input proof) and send cUSDT to `receiver`.
    function confidentialRedeem(
        externalEuint64 encryptedShares,
        bytes calldata inputProof,
        address receiver,
        address owner
    ) external returns (euint64 assets);

    /// @dev Redeem using an already-ACL-allowed euint64 handle.
    function confidentialRedeem(
        euint64 shares,
        address receiver,
        address owner
    ) external returns (euint64 assets);

    // ──────────────────── Operator ────────────────────

    /// @dev Authorize `operator` on vault shares until timestamp `until`.
    function setOperator(address operator, uint48 until) external;

    /// @dev Check if `spender` is operator for `holder` on vault shares.
    function isOperator(address holder, address spender) external view returns (bool);
}
```

---

## 5. User Flows & Privacy Analysis

| Step | Who | Action | Public info leaked |
|------|-----|--------|--------------------|
| **0. Wrap** | User | `USDT.approve(cUSDT, amount)` then `cUSDT.wrap(user, amount)` | ⚠️ The wrap amount (public ERC-20 transfer) |
| **1. Deposit** | User | `cUSDT.setOperator(vault, until)` then `vault.confidentialDeposit(eAssets, proof, user)` | ✅ **None** — only `ConfidentialTransfer` event with encrypted handle |
| **2. Hold** | — | Shares sit as `euint64` in vault's internal mapping | ✅ **None** — balance is encrypted |
| **3. Redeem** | User | `vault.confidentialRedeem(eShares, proof, user, user)` | ✅ **None** — vault transfers cUSDT back |
| **4. Unwrap** (optional) | User | `cUSDT.unwrap(...)` → `cUSDT.finalizeUnwrap(...)` | ⚠️ The unwrap amount (public decryption required) |

**Privacy boundary:** Steps 1–3 are fully confidential. Steps 0 and 4 are the only public-facing interactions and can be batched/aggregated in future versions.

---

## 6. Implementation Notes

1. **`ConfidentialVault` extends `ERC7984`** — the vault *is itself* a share token. Users receive confidential share tokens. No separate share-tracking contract needed.

2. **Deposit implementation** — internally calls:
   ```
   asset().confidentialTransferFrom(msg.sender, address(this), amount)
   ```
   (vault must be operator on cUSDT), then `_mint(receiver, amount)` to issue shares.

3. **Redeem implementation** — internally calls:
   ```
   _burn(owner, shares)
   ```
   then `asset().confidentialTransfer(receiver, shares)`.

4. **FHE ACL discipline** — every new `euint64` handle must call:
   ```
   FHE.allowThis(handle);
   FHE.allow(handle, user);
   ```

5. **Exchange rate** — MVP is 1:1. Future versions introduce a public `uint256 exchangeRateE18` updated by a keeper, using `FHE.mul(shares, FHE.asEuint64(rate))` for conversion (multiplication supported; division is not).

6. **FheConfig** — concrete contracts must inherit a Zama config (e.g. `ZamaEthereumConfig`) to configure the FHE precompile addresses.

---

## 7. Open Questions & Future Work

- [ ] **Yield strategy**: How to accumulate yield in the vault while keeping share ratios confidential? Likely requires a public exchange rate updated by a keeper/oracle.
- [ ] **Batch unwrap**: Aggregate multiple user withdrawals into a single public ERC-20 transfer to minimize individual amount leakage.
- [ ] **Emergency admin**: Should the vault have a pause mechanism? Could reuse `ERC7984Rwa`'s `Pausable` pattern.
- [ ] **Share transferability**: Should vault shares be freely transferable (like a liquid staking token) or locked?
- [ ] **Integration with Agora governance**: Can vault shares be used for confidential voting via `ERC7984Votes`?
- [ ] **Gas optimization**: FHE operations are expensive. Profile and optimize critical paths.

---

*Document created: 14 Feb 2026*  
*Based on: OpenZeppelin Confidential Contracts v0.3.1*

---

## 8. Implementation Status — MVP Complete ✅

All contracts compile successfully (Solidity 0.8.27, Hardhat, `viaIR: true`).

### Implemented Contracts

| File | Role | Status |
|------|------|--------|
| `contracts/MockUSDT.sol` | Standard ERC-20 mock (6 decimals, public `mint`) | ✅ |
| `contracts/CUSDTWrapper.sol` | `ERC7984ERC20Wrapper` + `ZamaEthereumConfig` — wraps MockUSDT into confidential cUSDT | ✅ |
| `contracts/IConfidentialVault.sol` | Vault interface — deposit/redeem overloads, errors, events | ✅ |
| `contracts/IConfidentialVaultEvents.sol` | Events interface — encrypted-only `ConfidentialDeposit` / `ConfidentialRedeem` | ✅ |
| `contracts/ConfidentialVault.sol` | Core vault — extends `ERC7984` (IS the share token), implements `IConfidentialVault` + `IERC7984Receiver` | ✅ |

### Key Design Decisions (actual implementation)

1. **No separate `ConfidentialShare.sol`** — the vault extends `ERC7984` directly, so vault shares = ERC-7984 balances.
2. **Three deposit paths**:
   - `confidentialDeposit(externalEuint64, proof, receiver)` — fresh encrypted input with proof.
   - `confidentialDeposit(euint64, receiver)` — already-ACL-allowed handle.
   - `asset.confidentialTransferAndCall(vault, amount, proof, data)` — vault implements `IERC7984Receiver` callback to auto-mint.
3. **Operator/disclose inherited from ERC-7984** — `setOperator`, `isOperator`, `requestDiscloseEncryptedAmount`, `discloseEncryptedAmount` are not redeclared in `IConfidentialVault`.
4. **Exchange rate** — stored as `uint256` (MVP = 1e18 = 1:1). Shares = assets at this rate.

### Dependencies

```
@openzeppelin/confidential-contracts  v0.3.1   (ERC7984, ERC7984ERC20Wrapper, FHESafeMath)
@openzeppelin/contracts                v5.4.0   (ERC20, ERC165, SafeERC20, SafeCast)
@fhevm/solidity                        v0.9.1   (FHE, euint64, ZamaEthereumConfig)
```

### Compile

```bash
cd core
npx hardhat compile
```

### Deployment Order

```
1. Deploy MockUSDT
2. Deploy CUSDTWrapper(MockUSDT.address)
3. Deploy ConfidentialVault(CUSDTWrapper.address, "Agora Vault Share", "avUSDT", "")
```

### User Flow (end-to-end)

```
# 1. Wrap public USDT → confidential cUSDT
MockUSDT.mint(user, 1_000_000)                    // 1 USDT (6 decimals)
MockUSDT.approve(CUSDTWrapper, 1_000_000)
CUSDTWrapper.wrap(user, 1_000_000)                 // → user now has 1 cUSDT (encrypted)

# 2. Deposit cUSDT into vault → receive shares
CUSDTWrapper.setOperator(ConfidentialVault, until)  // authorize vault
ConfidentialVault.confidentialDeposit(encryptedAmt, proof, user)

# 3. Redeem shares → receive cUSDT back
ConfidentialVault.confidentialRedeem(encryptedShares, proof, user, user)

# 4. (Optional) Unwrap cUSDT → public USDT
CUSDTWrapper.unwrap(user, user, encryptedAmt, proof)
CUSDTWrapper.finalizeUnwrap(burntAmount, cleartextAmount, decryptionProof)
```

---

## 9. Testing & Demo

### Test Suite

The comprehensive test suite lives at **`test/ConfidentialVault.ts`** and covers six categories:

| Suite | Tests | What's validated |
|-------|-------|-----------------|
| **A – Setup & Deployment** | A1–A7 | `asset()`, `exchangeRate()`, metadata, decimals, operator state |
| **B – Deposit** | B1–B6 | Basic deposit, event emission, deposit to another receiver, accumulation, totalAssets, `transferAndCall` callback deposit |
| **C – Redeem** | C1–C5 | Full redeem, event emission, partial redeem, cross-receiver redeem, totalAssets decrease |
| **D – Operator Delegation** | D1–D3 | Redeem on behalf via operator, `isOperator` false by default, multiple operators |
| **E – Invariants** | E1–E3 | `totalSupply == totalAssets` after deposit & after partial redeem, **no plaintext leaks** in events |
| **F – Negative / Edge** | F1–F7 | `address(0)` reverts, unauthorized operator redeem reverts, callback from non-asset reverts, FHE silent-0 on overdraft, deposit-0, missing cUSDT operator reverts |

#### Run tests

```bash
cd core
npx hardhat test test/ConfidentialVault.ts
```

#### Run all project tests

```bash
cd core
npx hardhat test
```

### Demo Task

A fully scripted Hardhat task deploys the stack and runs a deposit + redeem cycle:

```bash
# Local (fhevm mock mode)
cd core
npx hardhat vault-demo --network hardhat

# Testnet
npx hardhat vault-demo --network sepolia
```

The task performs:
1. Deploy MockUSDT → CUSDTWrapper → ConfidentialVault
2. Mint & wrap 100 USDT for Alice → 100 cUSDT
3. Alice sets vault as operator on cUSDT
4. Alice deposits 100 cUSDT → receives 100 avUSDT shares
5. Alice redeems 50 avUSDT shares → receives 50 cUSDT back
6. Prints summary with contract addresses

> **Privacy note**: The amounts are visible in the demo output only because the script knows them. On-chain, all balances and transfers remain fully encrypted (FHE).
