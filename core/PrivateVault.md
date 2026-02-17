# Encrypted Multi‑Strategy MetaVault

## 1. Overview

This document specifies an end‑to‑end architecture for a privacy‑preserving multi‑strategy vault using encrypted balances and encrypted shares.

Users interact with a single contract (MetaVault) but internally hold encrypted balances of multiple strategy shares.

The design ensures:

* Individual allocations remain private
* Shares are encrypted
* Yield accrues automatically via NAV updates
* No per‑user yield distribution loops
* $\mathcal{O}(1)$ complexity per interaction

---

# 2. Notation

Let:

* $k \in \{1, \dots, K\}$ denote strategies
* $i$ denote users

Encrypted values are denoted with ~ (tilde).

## Global State (per strategy k)


* $A_k(t)$ : total assets in strategy k at time t (economic value)
* $\tilde{S}_k(t)$ : total encrypted shares of strategy k

Share price:

$p_k(t) = \frac{A_k(t)}{S_k(t)}$

(Note: $S_k(t)$ is encrypted on-chain but exists economically.)

## User State

* $\tilde{s}_{i,k}(t)$ : encrypted share balance of user i in strategy k

User portfolio value:

$V_i(t) = \sum_k s_{i,k}(t) \cdot p_k(t)$

---

# 3. Deposit Workflow

User provides:

* Encrypted deposit amount $\tilde{d}_i$
* Encrypted allocation weights $\tilde{w}_{i,k}$

Constraint:

$\sum_k w_{i,k} = 1$

## Step 1 — Split Deposit Per Strategy

For each strategy k:

$$\tilde{d}_{i,k} = \tilde{d}_i \cdot \tilde{w}_{i,k}$$

## Step 2 — Mint Strategy Shares

If $S_k = 0$ (initialization case):

$$\tilde{s}_{i,k} = \tilde{d}_{i,k}$$

Else:

$$\tilde{s}_{i,k} = \tilde{d}_{i,k} \cdot \frac{\tilde{S}_k}{A_k}$$

## Step 3 — Update Global State

For each k:

$$\tilde{S}_k \leftarrow \tilde{S}_k + \tilde{s}_{i,k}$$
$$A_k \leftarrow A_k + d_{i,k}$$

Investment into DeFi occurs using aggregated capital per strategy.

---

# 4. Yield Accrual

Suppose strategy k earns return $r_k$ between t and t+1.

Then:

$$A_k(t+1) = A_k(t) \cdot (1 + r_k)$$

No user balances are modified.

Updated share price:

$$p_k(t+1) = \frac{A_k(t+1)}{S_k(t)}$$

User value updates implicitly:

$$V_i(t+1) = \sum_k s_{i,k} \cdot p_k(t+1)$$

Yield is therefore distributed automatically via price appreciation.

---

# 5. Withdrawal Workflow

User submits encrypted shares to burn:

$$\Delta \tilde{s}_{i,k}$$

For each strategy k:

$$\tilde{w}_{i,k} = \Delta \tilde{s}_{i,k} \cdot \frac{A_k}{S_k}$$

Aggregate withdrawal amount:

$$\tilde{w}_i = \sum_k \tilde{w}_{i,k}$$

## State Updates

For each k:

$$\tilde{S}_k \leftarrow \tilde{S}_k - \Delta \tilde{s}_{i,k}$$
$$A_k \leftarrow A_k - w_{i,k}$$

User receives:

* cUSDT (fully private), or
* USDT (requires decryption step)

---

# 6. Conservation Invariants

At all times:

$$\sum_i s_{i,k} = S_k$$

$$\sum_k A_k = \text{Total Vault Assets}$$

$$\sum_i V_i = \sum_k A_k$$

No value is created or destroyed outside yield.

---

# 7. Privacy Properties

Private:

* Individual balances $\tilde{s}_{i,k}$
* Allocation weights $\tilde{w}_{i,k}$
* Portfolio composition per user

Public:

* Total assets per strategy $A_k$
* Strategy performance
* Aggregate capital allocation

Optional:

* $A_k$ may also be encrypted if macro transparency is not desired

---

# 8. Computational Requirements

Required encrypted operations:

* Addition
* Subtraction
* Multiplication
* Division (or fixed‑point inverse approximation)

Division implementation option:

$$\mathrm{price}_k = A_k \cdot \mathrm{inv}(S_k)$$

where $\mathrm{inv}(S_k)$ is a fixed‑precision multiplicative inverse.

---

# 9. Liquidity Management

Withdrawals require liquidity per strategy.

Options:

1. Maintain liquidity buffer per strategy
2. Batch withdrawals periodically
3. Partial unwind from DeFi protocols

---

# 10. Scalability

State complexity:

$\mathcal{O}(K + N \cdot K)$

Per interaction cost:

$\mathcal{O}(K)$

No per‑user yield distribution loops required.

---

# 11. Design Summary

This architecture ensures:

* One MetaVault contract
* Multiple strategy share classes
* Encrypted balances per strategy
* Automatic yield accrual via NAV
* No need for live yield distribution

The key principle is:

```
Yield changes A_k.
Share price updates implicitly.
User value adjusts automatically.
```

End of specification.
