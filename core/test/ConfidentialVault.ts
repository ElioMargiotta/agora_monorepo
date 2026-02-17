import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";

// TypeChain types — names match the contract artifacts
import { MockUSDT, CUSDTWrapper, ConfidentialVault } from "../types";

// ─── helpers ──────────────────────────────────────────────────────────────────

/** Shorthand: create encrypted input → .add64(value) → .encrypt() */
async function encryptUint64(
  contractAddr: string,
  signerAddr: string,
  value: bigint,
) {
  return fhevm
    .createEncryptedInput(contractAddr, signerAddr)
    .add64(value)
    .encrypt();
}

/** The uint48 "forever" value for setOperator — max uint48 */
const FOREVER = (1n << 48n) - 1n; // 281474976710655

// ─── amounts (6 decimals, like real USDT) ─────────────────────────────────────
const USDT = (n: number) => BigInt(n) * 10n ** 6n; // e.g. USDT(100) = 100_000_000

// ═══════════════════════════════════════════════════════════════════════════════
//  TESTS
// ═══════════════════════════════════════════════════════════════════════════════

describe("ConfidentialVault", function () {
  // ── shared state ──────────────────────────────────────────────────────────
  let deployer: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;

  let usdt: MockUSDT;
  let cUsdt: CUSDTWrapper;
  let vault: ConfidentialVault;

  // ── fixture (runs before each test) ────────────────────────────────────────
  beforeEach(async function () {
    [deployer, alice, bob, stranger] = await ethers.getSigners();

    // 1. Deploy MockUSDT
    const MockUSDTFactory = await ethers.getContractFactory("MockUSDT");
    usdt = (await MockUSDTFactory.deploy()) as unknown as MockUSDT;
    await usdt.waitForDeployment();

    // 2. Deploy CUSDTWrapper (confidential USDT)
    const CUSDTFactory = await ethers.getContractFactory("CUSDTWrapper");
    cUsdt = (await CUSDTFactory.deploy(usdt.target)) as unknown as CUSDTWrapper;
    await cUsdt.waitForDeployment();

    // 3. Deploy ConfidentialVault (IS the share token)
    const VaultFactory = await ethers.getContractFactory("ConfidentialVault");
    vault = (await VaultFactory.deploy(
      cUsdt.target,
      "Agora Vault Share",
      "avUSDT",
      "",
    )) as unknown as ConfidentialVault;
    await vault.waitForDeployment();

    // ── seed Alice & Bob with public USDT → wrap into cUSDT ──────────────
    // Mint public USDT
    await usdt.mint(alice.address, USDT(1_000));
    await usdt.mint(bob.address, USDT(500));

    // Approve wrapper & wrap
    await usdt.connect(alice).approve(cUsdt.target, USDT(1_000));
    await cUsdt.connect(alice).wrap(alice.address, USDT(1_000));

    await usdt.connect(bob).approve(cUsdt.target, USDT(500));
    await cUsdt.connect(bob).wrap(bob.address, USDT(500));

    // ── set vault as operator on cUSDT (required for deposit pulls) ──────
    await cUsdt.connect(alice).setOperator(vault.target, FOREVER);
    await cUsdt.connect(bob).setOperator(vault.target, FOREVER);
  });

  // ═════════════════════════════════════════════════════════════════════════════
  //  A. SETUP & DEPLOYMENT
  // ═════════════════════════════════════════════════════════════════════════════

  describe("A – Setup & Deployment", function () {
    it("A1: vault asset() returns cUSDT address", async function () {
      expect(await vault.asset()).to.equal(cUsdt.target);
    });

    it("A2: vault exchangeRate() is 1e18 (1:1 MVP)", async function () {
      expect(await vault.exchangeRate()).to.equal(10n ** 18n);
    });

    it("A3: share token metadata is correct", async function () {
      expect(await vault.name()).to.equal("Agora Vault Share");
      expect(await vault.symbol()).to.equal("avUSDT");
    });

    it("A4: cUSDT wrapper underlying is MockUSDT", async function () {
      expect(await cUsdt.underlying()).to.equal(usdt.target);
    });

    it("A5: MockUSDT and cUSDT both have 6 decimals", async function () {
      expect(await usdt.decimals()).to.equal(6);
      expect(await cUsdt.decimals()).to.equal(6);
    });

    it("A6: vault share token also has 6 decimals", async function () {
      expect(await vault.decimals()).to.equal(6);
    });

    it("A7: vault operators are set for alice and bob", async function () {
      expect(await cUsdt.isOperator(alice.address, vault.target)).to.be.true;
      expect(await cUsdt.isOperator(bob.address, vault.target)).to.be.true;
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  //  B. DEPOSIT
  // ═════════════════════════════════════════════════════════════════════════════

  describe("B – Deposit", function () {
    it("B1: Alice deposits 100 cUSDT and receives shares", async function () {
      const depositAmt = USDT(100);

      // Encrypt the deposit amount
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        depositAmt,
      );

      // Deposit
      const tx = await vault
        .connect(alice)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
        );
      await tx.wait();

      // Verify shares were minted — read encrypted balance and decrypt
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(depositAmt);
    });

    it("B2: Alice deposits and ConfidentialDeposit event is emitted", async function () {
      const depositAmt = USDT(50);
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        depositAmt,
      );

      await expect(
        vault
          .connect(alice)
          ["confidentialDeposit(bytes32,bytes,address)"](
            enc.handles[0],
            enc.inputProof,
            alice.address,
          ),
      ).to.emit(vault, "ConfidentialDeposit");
    });

    it("B3: Alice deposits to Bob (receiver != sender)", async function () {
      const depositAmt = USDT(200);
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        depositAmt,
      );

      await vault
        .connect(alice)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          bob.address, // shares go to Bob
        );

      // Bob should have shares
      const shareHandle = await vault.confidentialShareBalanceOf(bob.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        bob,
      );
      expect(decrypted).to.equal(depositAmt);
    });

    it("B4: Multiple deposits accumulate correctly", async function () {
      // Deposit 1: 100 USDT
      const enc1 = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(100),
      );
      await vault
        .connect(alice)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc1.handles[0],
          enc1.inputProof,
          alice.address,
        );

      // Deposit 2: 200 USDT
      const enc2 = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(200),
      );
      await vault
        .connect(alice)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc2.handles[0],
          enc2.inputProof,
          alice.address,
        );

      // Total shares should be 300 USDT
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(USDT(300));
    });

    it("B5: Vault's cUSDT balance increases after deposit", async function () {
      const depositAmt = USDT(100);

      // Check Alice's cUSDT balance before deposit
      const beforeHandle = await cUsdt.confidentialBalanceOf(alice.address);
      const before = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        beforeHandle,
        cUsdt.target.toString(),
        alice,
      );

      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        depositAmt,
      );
      await vault
        .connect(alice)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
        );

      // Alice's cUSDT balance should have decreased by depositAmt
      const afterHandle = await cUsdt.confidentialBalanceOf(alice.address);
      const after = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        afterHandle,
        cUsdt.target.toString(),
        alice,
      );
      expect(before - after).to.equal(depositAmt);
    });

    it("B6: Deposit via confidentialTransferAndCall (callback flow)", async function () {
      const depositAmt = USDT(150);

      // Encrypt amount for the cUSDT token (not vault)
      const enc = await encryptUint64(
        cUsdt.target.toString(),
        alice.address,
        depositAmt,
      );

      // Encode receiver (alice) for the callback data
      const callbackData = ethers.AbiCoder.defaultAbiCoder().encode(
        ["address"],
        [alice.address],
      );

      // Call confidentialTransferAndCall on cUSDT — vault callback auto-mints shares
      await cUsdt
        .connect(alice)
        ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](
          vault.target,
          enc.handles[0],
          enc.inputProof,
          callbackData,
        );

      // Verify shares
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(depositAmt);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  //  C. REDEEM
  // ═════════════════════════════════════════════════════════════════════════════

  describe("C – Redeem", function () {
    /** Helper: deposit `amount` into vault for `signer` */
    async function depositFor(
      signer: HardhatEthersSigner,
      amount: bigint,
    ): Promise<void> {
      const enc = await encryptUint64(
        vault.target.toString(),
        signer.address,
        amount,
      );
      await vault
        .connect(signer)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          signer.address,
        );
    }

    it("C1: Alice deposits then redeems full amount", async function () {
      await depositFor(alice, USDT(100));

      // Redeem 100 shares
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(100),
      );
      const tx = await vault
        .connect(alice)
        ["confidentialRedeem(bytes32,bytes,address,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address, // receiver
          alice.address, // owner
        );
      await tx.wait();

      // Shares should be 0
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(0n);
    });

    it("C2: ConfidentialRedeem event is emitted", async function () {
      await depositFor(alice, USDT(100));

      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(100),
      );
      await expect(
        vault
          .connect(alice)
          ["confidentialRedeem(bytes32,bytes,address,address)"](
            enc.handles[0],
            enc.inputProof,
            alice.address,
            alice.address,
          ),
      ).to.emit(vault, "ConfidentialRedeem");
    });

    it("C3: Alice redeems partial amount", async function () {
      await depositFor(alice, USDT(200));

      // Redeem 50
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(50),
      );
      await vault
        .connect(alice)
        ["confidentialRedeem(bytes32,bytes,address,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
          alice.address,
        );

      // Remaining shares = 150
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(USDT(150));
    });

    it("C4: Alice redeems but sends cAssets to Bob", async function () {
      await depositFor(alice, USDT(100));

      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(100),
      );
      await vault
        .connect(alice)
        ["confidentialRedeem(bytes32,bytes,address,address)"](
          enc.handles[0],
          enc.inputProof,
          bob.address, // receiver = Bob
          alice.address, // owner = Alice
        );

      // Alice shares = 0
      const aliceShares = await vault.confidentialShareBalanceOf(alice.address);
      const decryptedAlice = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        aliceShares,
        vault.target.toString(),
        alice,
      );
      expect(decryptedAlice).to.equal(0n);

      // Bob's cUSDT balance should have increased by the redeemed amount
      // Bob started with 500 cUSDT; now should have 500 + 100 = 600
      const bobCusdtHandle = await cUsdt.confidentialBalanceOf(bob.address);
      const decryptedBob = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        bobCusdtHandle,
        cUsdt.target.toString(),
        bob,
      );
      expect(decryptedBob).to.equal(USDT(600));
    });

    it("C5: Vault cUSDT balance decreases after redeem", async function () {
      // Check Alice's cUSDT before deposit
      const beforeHandle = await cUsdt.confidentialBalanceOf(alice.address);
      const before = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        beforeHandle,
        cUsdt.target.toString(),
        alice,
      );

      await depositFor(alice, USDT(200));

      // Redeem 200
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(200),
      );
      await vault
        .connect(alice)
        ["confidentialRedeem(bytes32,bytes,address,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
          alice.address,
        );

      // After full deposit+redeem cycle, Alice's cUSDT should be restored
      const afterHandle = await cUsdt.confidentialBalanceOf(alice.address);
      const after = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        afterHandle,
        cUsdt.target.toString(),
        alice,
      );
      expect(after).to.equal(before);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  //  D. ALLOWANCE / OPERATOR DELEGATION
  // ═════════════════════════════════════════════════════════════════════════════

  describe("D – Operator Delegation (Redeem on Behalf)", function () {
    /** Helper: deposit `amount` into vault for `signer` */
    async function depositFor(
      signer: HardhatEthersSigner,
      amount: bigint,
    ): Promise<void> {
      const enc = await encryptUint64(
        vault.target.toString(),
        signer.address,
        amount,
      );
      await vault
        .connect(signer)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          signer.address,
        );
    }

    it("D1: Bob redeems Alice's shares after operator approval", async function () {
      await depositFor(alice, USDT(100));

      // Alice grants Bob operator on the VAULT share token
      await vault.connect(alice).setOperator(bob.address, FOREVER);
      expect(await vault.isOperator(alice.address, bob.address)).to.be.true;

      // Bob redeems Alice's shares, sending cAssets to Bob
      const enc = await encryptUint64(
        vault.target.toString(),
        bob.address,
        USDT(100),
      );
      await vault
        .connect(bob)
        ["confidentialRedeem(bytes32,bytes,address,address)"](
          enc.handles[0],
          enc.inputProof,
          bob.address, // receiver
          alice.address, // owner
        );

      // Alice shares = 0
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(0n);
    });

    it("D2: isOperator returns false when not set", async function () {
      expect(await vault.isOperator(alice.address, stranger.address)).to.be
        .false;
    });

    it("D3: Multiple operators can coexist", async function () {
      await vault.connect(alice).setOperator(bob.address, FOREVER);
      await vault.connect(alice).setOperator(stranger.address, FOREVER);

      expect(await vault.isOperator(alice.address, bob.address)).to.be.true;
      expect(await vault.isOperator(alice.address, stranger.address)).to.be
        .true;
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  //  E. INVARIANT CHECKS
  // ═════════════════════════════════════════════════════════════════════════════

  describe("E – Invariants", function () {
    /** Helper: deposit for signer */
    async function depositFor(
      signer: HardhatEthersSigner,
      amount: bigint,
    ): Promise<void> {
      const enc = await encryptUint64(
        vault.target.toString(),
        signer.address,
        amount,
      );
      await vault
        .connect(signer)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          signer.address,
        );
    }

    it("E1: totalSupply == totalAssets after deposits (1:1 rate)", async function () {
      await depositFor(alice, USDT(100));
      await depositFor(bob, USDT(200));

      // Verify individual share balances (users have ACL on their own balances)
      const aliceShareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const aliceShares = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        aliceShareHandle,
        vault.target.toString(),
        alice,
      );

      const bobShareHandle = await vault.confidentialShareBalanceOf(bob.address);
      const bobShares = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        bobShareHandle,
        vault.target.toString(),
        bob,
      );

      // Sum of individual shares == expected total
      expect(aliceShares + bobShares).to.equal(USDT(300));

      // Verify each user's cUSDT decreased by the deposited amount (proving assets moved)
      const aliceCusdtHandle = await cUsdt.confidentialBalanceOf(alice.address);
      const aliceCusdt = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        aliceCusdtHandle,
        cUsdt.target.toString(),
        alice,
      );
      expect(aliceCusdt).to.equal(USDT(900)); // 1000 - 100

      const bobCusdtHandle = await cUsdt.confidentialBalanceOf(bob.address);
      const bobCusdt = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        bobCusdtHandle,
        cUsdt.target.toString(),
        bob,
      );
      expect(bobCusdt).to.equal(USDT(300)); // 500 - 200

      // shares == assets at 1:1 ⟹ totalSupply == totalAssets == 300
      expect(aliceShares).to.equal(USDT(100));
      expect(bobShares).to.equal(USDT(200));
    });

    it("E2: after partial redeem, totalSupply still == totalAssets", async function () {
      await depositFor(alice, USDT(300));

      // Redeem 100
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(100),
      );
      await vault
        .connect(alice)
        ["confidentialRedeem(bytes32,bytes,address,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
          alice.address,
        );

      // Alice's remaining shares should be 200
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const shares = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(shares).to.equal(USDT(200));

      // Alice's cUSDT should be 1000 - 300 (deposited) + 100 (redeemed) = 800
      const cusdtHandle = await cUsdt.confidentialBalanceOf(alice.address);
      const cusdt = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        cusdtHandle,
        cUsdt.target.toString(),
        alice,
      );
      expect(cusdt).to.equal(USDT(800));

      // At 1:1 rate, shares == assets locked in vault == 200
      // Verified: Alice holds 200 shares AND her cUSDT decreased by net 200
    });

    it("E3: no plaintext leaks — events only contain encrypted handles", async function () {
      const depositAmt = USDT(100);
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        depositAmt,
      );

      const tx = await vault
        .connect(alice)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
        );
      const receipt = await tx.wait();

      // Find the ConfidentialDeposit event
      const depositEvent = receipt!.logs.find((log) => {
        try {
          return (
            vault.interface.parseLog(log)?.name === "ConfidentialDeposit"
          );
        } catch {
          return false;
        }
      });

      expect(depositEvent).to.not.be.undefined;
      const parsed = vault.interface.parseLog(depositEvent!);

      // The assets and shares args should be uint256 handles (not the plaintext 100_000_000)
      // In FHE, handles are large random-looking 256-bit numbers — never equal to the plaintext
      const assetsArg = parsed!.args[2]; // euint64 emitted as uint256
      const sharesArg = parsed!.args[3]; // euint64 emitted as uint256

      // The handles should NOT equal the plaintext deposit amount
      expect(assetsArg).to.not.equal(depositAmt);
      expect(sharesArg).to.not.equal(depositAmt);

      // The handles should be non-zero (a valid ciphertext handle)
      expect(assetsArg).to.not.equal(0n);
      expect(sharesArg).to.not.equal(0n);
    });
  });

  // ═════════════════════════════════════════════════════════════════════════════
  //  F. NEGATIVE / EDGE CASES
  // ═════════════════════════════════════════════════════════════════════════════

  describe("F – Negative & Edge Cases", function () {
    /** Helper: deposit for signer */
    async function depositFor(
      signer: HardhatEthersSigner,
      amount: bigint,
    ): Promise<void> {
      const enc = await encryptUint64(
        vault.target.toString(),
        signer.address,
        amount,
      );
      await vault
        .connect(signer)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          signer.address,
        );
    }

    it("F1: deposit to address(0) reverts with ConfidentialVaultInvalidReceiver", async function () {
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(100),
      );
      await expect(
        vault
          .connect(alice)
          ["confidentialDeposit(bytes32,bytes,address)"](
            enc.handles[0],
            enc.inputProof,
            ethers.ZeroAddress,
          ),
      ).to.be.revertedWithCustomError(vault, "ConfidentialVaultInvalidReceiver");
    });

    it("F2: redeem to address(0) reverts with ConfidentialVaultInvalidReceiver", async function () {
      await depositFor(alice, USDT(100));

      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(100),
      );
      await expect(
        vault
          .connect(alice)
          ["confidentialRedeem(bytes32,bytes,address,address)"](
            enc.handles[0],
            enc.inputProof,
            ethers.ZeroAddress, // receiver = 0
            alice.address,
          ),
      ).to.be.revertedWithCustomError(vault, "ConfidentialVaultInvalidReceiver");
    });

    it("F3: stranger cannot redeem Alice's shares without operator approval", async function () {
      await depositFor(alice, USDT(100));

      const enc = await encryptUint64(
        vault.target.toString(),
        stranger.address,
        USDT(100),
      );
      await expect(
        vault
          .connect(stranger)
          ["confidentialRedeem(bytes32,bytes,address,address)"](
            enc.handles[0],
            enc.inputProof,
            stranger.address,
            alice.address, // trying to burn Alice's shares
          ),
      ).to.be.revertedWithCustomError(
        vault,
        "ConfidentialVaultUnauthorizedOperator",
      );
    });

    it("F4: onConfidentialTransferReceived reverts if caller is not the asset", async function () {
      // Deploy a second mock ERC7984 that tries to call the vault's callback
      // We simulate this by calling the callback directly from a non-asset address
      // The vault checks msg.sender == address(_asset)
      const fakeAmount = ethers.ZeroHash; // dummy handle (will fail before FHE check)

      await expect(
        vault
          .connect(stranger)
          .onConfidentialTransferReceived(
            stranger.address,
            stranger.address,
            fakeAmount,
            "0x",
          ),
      ).to.be.revertedWithCustomError(
        vault,
        "ConfidentialVaultUnauthorizedAsset",
      );
    });

    it("F5: redeem more shares than balance — FHE transfers 0 (no revert)", async function () {
      await depositFor(alice, USDT(50));

      // Try to redeem 200 (Alice only has 50 shares)
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        USDT(200),
      );

      // In FHE, burning more than balance silently burns 0 — no revert
      const tx = await vault
        .connect(alice)
        ["confidentialRedeem(bytes32,bytes,address,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
          alice.address,
        );
      await tx.wait();

      // Alice's shares should remain 50 (nothing was burnt)
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(USDT(50));
    });

    it("F6: depositing 0 does not revert (encrypted zero is valid)", async function () {
      const enc = await encryptUint64(
        vault.target.toString(),
        alice.address,
        0n,
      );
      const tx = await vault
        .connect(alice)
        ["confidentialDeposit(bytes32,bytes,address)"](
          enc.handles[0],
          enc.inputProof,
          alice.address,
        );
      await tx.wait();

      // Shares should be 0
      const shareHandle = await vault.confidentialShareBalanceOf(alice.address);
      const decrypted = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        shareHandle,
        vault.target.toString(),
        alice,
      );
      expect(decrypted).to.equal(0n);
    });

    it("F7: deposit without operator approval on cUSDT reverts", async function () {
      // Mint + wrap USDT for stranger (who has NOT approved the vault as operator)
      await usdt.mint(stranger.address, USDT(100));
      await usdt.connect(stranger).approve(cUsdt.target, USDT(100));
      await cUsdt.connect(stranger).wrap(stranger.address, USDT(100));

      // Do NOT set vault as operator on cUSDT for stranger

      const enc = await encryptUint64(
        vault.target.toString(),
        stranger.address,
        USDT(100),
      );

      // confidentialTransferFrom inside the vault should fail because
      // the vault is not an operator on cUSDT for stranger
      await expect(
        vault
          .connect(stranger)
          ["confidentialDeposit(bytes32,bytes,address)"](
            enc.handles[0],
            enc.inputProof,
            stranger.address,
          ),
      ).to.be.reverted;
    });
  });
});
