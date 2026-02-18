import { task } from "hardhat/config";
import { FhevmType } from "@fhevm/hardhat-plugin";

/**
 * vault-demo — Complete end-to-end workflow proving the math:
 *
 *   Alice starts with 100 USDT
 *   → wrap → deposit → keeper unwraps vault → yield 5% → wrap 105 back
 *   → update rate → Alice redeems → Alice unwraps → Alice has 105 USDT
 *
 * Usage:
 *   npx hardhat vault-demo --network localhost
 */
task("vault-demo", "Full ConfidentialVault cycle — deposit → real unwrap → yield 5% → redeem → verify math", async (_taskArgs, hre) => {
  const { ethers, fhevm: fhevmPlugin } = hre;
  await fhevmPlugin.initializeCLIApi();

  const [deployer, alice] = await ethers.getSigners();
  const USDT = (n: number) => BigInt(n) * 1_000_000n; // 6 decimals helper
  const fmt = (raw: bigint) => `${raw} (${Number(raw) / 1e6} USDT)`;

  console.log("\n🏦  ConfidentialVault — Complete Math Demo (5% yield)");
  console.log("═══════════════════════════════════════════════════════════");
  console.log("Deployer (keeper):", deployer.address);
  console.log("Alice:            ", alice.address);

  // ════════════════════════════════════════════════════════════════════════
  // 0. Fund Alice with gas
  // ════════════════════════════════════════════════════════════════════════
  console.log("\n⏳ Step 0 — Sending 0.001 ETH to Alice for gas...");
  const fundTx = await deployer.sendTransaction({
    to: alice.address,
    value: ethers.parseEther("0.001"),
  });
  await fundTx.wait();
  console.log("✅ Done\n");

  // ════════════════════════════════════════════════════════════════════════
  // 1. Deploy contracts
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 1 — Deploying MockUSDT, CUSDTWrapper, ConfidentialVault, MockYieldStrategy...");

  const MockUSDT = await ethers.getContractFactory("MockUSDT");
  const usdt = await MockUSDT.deploy();
  await usdt.waitForDeployment();

  const CUSDTWrapper = await ethers.getContractFactory("CUSDTWrapper");
  const cUsdt = await CUSDTWrapper.deploy(usdt.target);
  await cUsdt.waitForDeployment();

  const Vault = await ethers.getContractFactory("ConfidentialVault");
  const vault = await Vault.deploy(cUsdt.target, "Agora Vault Share", "avUSDT", "");
  await vault.waitForDeployment();

  const Strategy = await ethers.getContractFactory("MockYieldStrategy");
  const strategy = await Strategy.deploy(usdt.target, 10_500n); // 1.05×
  await strategy.waitForDeployment();

  console.log("   MockUSDT:          ", usdt.target.toString());
  console.log("   CUSDTWrapper:      ", cUsdt.target.toString());
  console.log("   ConfidentialVault:  ", vault.target.toString());
  console.log("   MockYieldStrategy: ", strategy.target.toString());
  console.log("   Exchange rate:     ", (await vault.exchangeRate()).toString(), "(1_000_000 = 1:1)");
  console.log("   Yield:              5% (10_500 bps)");
  console.log("✅ All contracts deployed\n");

  // ════════════════════════════════════════════════════════════════════════
  // 2. Mint 100 USDT → Alice, wrap → 100 cUSDT
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 2 — Mint 100 USDT for Alice → wrap into cUSDT...");
  await (await usdt.mint(alice.address, USDT(100))).wait();
  await (await usdt.connect(alice).approve(cUsdt.target, USDT(100))).wait();
  await (await cUsdt.connect(alice).wrap(alice.address, USDT(100))).wait();

  const aliceUsdt0 = await usdt.balanceOf(alice.address);
  console.log("   Alice USDT:  ", fmt(aliceUsdt0));
  console.log("   Alice cUSDT:  100.000000 (encrypted — we'll verify via decrypt)");
  console.log("✅ Alice holds 100 cUSDT\n");

  // ════════════════════════════════════════════════════════════════════════
  // 3. Alice sets vault as operator on cUSDT + deposits 100 cUSDT
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 3 — Alice deposits 100 cUSDT into the vault...");
  const FOREVER = (1n << 48n) - 1n;
  await (await cUsdt.connect(alice).setOperator(vault.target, FOREVER)).wait();

  const depositEnc = await fhevmPlugin
    .createEncryptedInput(vault.target.toString(), alice.address)
    .add64(USDT(100))
    .encrypt();

  await (await vault
    .connect(alice)
    ["confidentialDeposit(bytes32,bytes,address)"](
      depositEnc.handles[0],
      depositEnc.inputProof,
      alice.address,
    )).wait();

  // Decrypt Alice's shares to prove deposit
  const sharesH = await vault.confidentialShareBalanceOf(alice.address);
  const aliceShares = await fhevmPlugin.userDecryptEuint(
    FhevmType.euint64, sharesH, vault.target.toString(), alice,
  );
  console.log("   Alice shares: ", fmt(aliceShares), "(decrypted)");
  console.log("   Rate:         ", (await vault.exchangeRate()).toString(), "(still 1:1)");
  console.log("✅ Alice deposited 100 cUSDT → 100 shares\n");

  // ════════════════════════════════════════════════════════════════════════
  // 4. Keeper ACTUALLY unwraps vault's 100 cUSDT → 100 USDT
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 4 — Keeper unwraps vault's 100 cUSDT → 100 USDT (REAL unwrap)...");

  // Keeper gets operator rights on cUSDT for the vault address
  await (await vault.connect(deployer).authorizeKeeperOnAsset()).wait();
  console.log("   ✅ Keeper authorized as operator on cUSDT for vault");

  // Encrypt the amount to unwrap
  const unwrapEnc = await fhevmPlugin
    .createEncryptedInput(cUsdt.target.toString(), deployer.address)
    .add64(USDT(100))
    .encrypt();

  // unwrap(from=vault, to=keeper, amount)
  const unwrapTx = await cUsdt
    .connect(deployer)
    ["unwrap(address,address,bytes32,bytes)"](
      vault.target,
      deployer.address,
      unwrapEnc.handles[0],
      unwrapEnc.inputProof,
    );
  const unwrapReceipt = await unwrapTx.wait();
  console.log("   ✅ unwrap() called — vault's cUSDT burned");

  // Get burntAmount handle from UnwrapRequested event
  const unwrapEvent = unwrapReceipt!.logs.find((log: any) => {
    try { return cUsdt.interface.parseLog(log)?.name === "UnwrapRequested"; }
    catch { return false; }
  });
  const burntHandle = cUsdt.interface.parseLog(unwrapEvent!)!.args[1] as `0x${string}`;

  // Public decrypt → get cleartext + proof
  const dec = await fhevmPlugin.publicDecrypt([burntHandle]);
  const cleartext = Number(dec.clearValues[burntHandle]);
  console.log("   ✅ publicDecrypt:", cleartext, `(${cleartext / 1e6} USDT)`);

  // Finalize unwrap → actual USDT transfer to keeper
  await (await cUsdt.finalizeUnwrap(burntHandle, cleartext, dec.decryptionProof)).wait();
  const keeperUsdt = await usdt.balanceOf(deployer.address);
  console.log("   ✅ finalizeUnwrap done — keeper USDT:", fmt(keeperUsdt));
  console.log("✅ Vault's cUSDT → burned → decrypted → 100 USDT in keeper wallet\n");

  // ════════════════════════════════════════════════════════════════════════
  // 5. Keeper deposits 100 USDT into yield strategy → gets 105 USDT
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 5 — Keeper runs yield strategy (simulating Aave, 5% daily)...");
  await (await usdt.connect(deployer).approve(strategy.target, USDT(100))).wait();
  await (await strategy.connect(deployer).executeYield(USDT(100))).wait();

  const keeperUsdtAfter = await usdt.balanceOf(deployer.address);
  console.log("   Input:  ", fmt(USDT(100)));
  console.log("   Output: ", fmt(keeperUsdtAfter));
  console.log("   Profit: ", fmt(keeperUsdtAfter - USDT(100)));
  console.log("✅ Strategy returned 105 USDT (100 × 1.05)\n");

  // ════════════════════════════════════════════════════════════════════════
  // 6. Keeper wraps 105 USDT → 105 cUSDT to vault
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 6 — Keeper wraps 105 USDT → cUSDT back to vault...");
  await (await usdt.connect(deployer).approve(cUsdt.target, USDT(105))).wait();
  await (await cUsdt.connect(deployer).wrap(vault.target, USDT(105))).wait();

  const keeperUsdtFinal = await usdt.balanceOf(deployer.address);
  console.log("   Keeper USDT left:", fmt(keeperUsdtFinal));
  console.log("✅ Vault now holds 105 cUSDT (was 100 before yield)\n");

  // ════════════════════════════════════════════════════════════════════════
  // 7. Keeper updates exchange rate → 1.05 (1_050_000)
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 7 — Keeper updates exchange rate to 1.05...");
  const rateBefore = await vault.exchangeRate();
  await (await vault.connect(deployer).updateExchangeRate(1_050_000n)).wait();
  const rateAfter = await vault.exchangeRate();
  console.log("   Rate before:", rateBefore.toString(), `(${Number(rateBefore) / 1e6})`);
  console.log("   Rate after: ", rateAfter.toString(), `(${Number(rateAfter) / 1e6})`);
  console.log("✅ Rate updated — 100 shares now redeems 105 cUSDT\n");

  // ════════════════════════════════════════════════════════════════════════
  // 8. Alice redeems ALL 100 shares → expects 105 cUSDT
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 8 — Alice redeems 100 shares (100 × 1.05 = 105 cUSDT)...");
  const redeemEnc = await fhevmPlugin
    .createEncryptedInput(vault.target.toString(), alice.address)
    .add64(USDT(100))
    .encrypt();

  await (await vault
    .connect(alice)
    ["confidentialRedeem(bytes32,bytes,address,address)"](
      redeemEnc.handles[0],
      redeemEnc.inputProof,
      alice.address,
      alice.address,
    )).wait();

  // Decrypt shares after redeem → should be 0
  const sharesAfterH = await vault.confidentialShareBalanceOf(alice.address);
  const sharesAfter = await fhevmPlugin.userDecryptEuint(
    FhevmType.euint64, sharesAfterH, vault.target.toString(), alice,
  );
  console.log("   Alice shares left:", fmt(sharesAfter));

  // Decrypt cUSDT balance → should be 105
  const cusdtH = await cUsdt.confidentialBalanceOf(alice.address);
  const aliceCusdt = await fhevmPlugin.userDecryptEuint(
    FhevmType.euint64, cusdtH, cUsdt.target.toString(), alice,
  );
  console.log("   Alice cUSDT:     ", fmt(aliceCusdt), "(decrypted)");
  console.log("✅ Alice redeemed 100 shares → 105 cUSDT\n");

  // ════════════════════════════════════════════════════════════════════════
  // 9. Alice unwraps 105 cUSDT → 105 USDT
  // ════════════════════════════════════════════════════════════════════════
  console.log("⏳ Step 9 — Alice unwraps 105 cUSDT → 105 USDT...");

  const aliceUnwrapEnc = await fhevmPlugin
    .createEncryptedInput(cUsdt.target.toString(), alice.address)
    .add64(USDT(105))
    .encrypt();

  const aliceUnwrapTx = await cUsdt
    .connect(alice)
    ["unwrap(address,address,bytes32,bytes)"](
      alice.address,
      alice.address,
      aliceUnwrapEnc.handles[0],
      aliceUnwrapEnc.inputProof,
    );
  const aliceUnwrapReceipt = await aliceUnwrapTx.wait();

  const aliceUnwrapEvt = aliceUnwrapReceipt!.logs.find((log: any) => {
    try { return cUsdt.interface.parseLog(log)?.name === "UnwrapRequested"; }
    catch { return false; }
  });
  const aliceBurntHandle = cUsdt.interface.parseLog(aliceUnwrapEvt!)!.args[1] as `0x${string}`;

  const aliceDec = await fhevmPlugin.publicDecrypt([aliceBurntHandle]);
  const aliceCleartext = Number(aliceDec.clearValues[aliceBurntHandle]);
  console.log("   ✅ publicDecrypt:", aliceCleartext, `(${aliceCleartext / 1e6} USDT)`);

  await (await cUsdt.finalizeUnwrap(aliceBurntHandle, aliceCleartext, aliceDec.decryptionProof)).wait();

  const aliceUsdtFinal = await usdt.balanceOf(alice.address);
  console.log("   ✅ finalizeUnwrap done");
  console.log("   Alice USDT balance:", fmt(aliceUsdtFinal));
  console.log("✅ Alice holds 105 USDT\n");

  // ════════════════════════════════════════════════════════════════════════
  // 10. MATH PROOF
  // ════════════════════════════════════════════════════════════════════════
  const aliceUsdtStart = USDT(100);
  const aliceUsdtEnd = aliceUsdtFinal;
  const profit = aliceUsdtEnd - aliceUsdtStart;
  const pctReturn = (Number(profit) / Number(aliceUsdtStart) * 100).toFixed(1);

  console.log("═══════════════════════════════════════════════════════════");
  console.log("📊  MATH PROOF");
  console.log("═══════════════════════════════════════════════════════════");
  console.log("");
  console.log("  Alice started with:     ", fmt(aliceUsdtStart));
  console.log("  Alice ended with:       ", fmt(aliceUsdtEnd));
  console.log("  Profit:                 ", fmt(profit), `(${pctReturn}%)`);
  console.log("");
  console.log("  ┌─────────────────────────────────────────────────────┐");
  console.log("  │  100 USDT                                          │");
  console.log("  │   → wrap → 100 cUSDT (encrypted)                   │");
  console.log("  │   → deposit → 100 shares (encrypted)               │");
  console.log("  │   → keeper unwraps vault → 100 USDT (real unwrap)  │");
  console.log("  │   → yield strategy → 105 USDT (100 × 1.05)        │");
  console.log("  │   → wrap 105 → vault gets 105 cUSDT               │");
  console.log("  │   → rate updated 1.00 → 1.05                       │");
  console.log("  │   → redeem 100 shares × 1.05 = 105 cUSDT          │");
  console.log("  │   → unwrap 105 cUSDT → 105 USDT                   │");
  console.log("  │                                                     │");
  console.log("  │  ✅ Alice: 100 USDT → 105 USDT (+5 USDT profit)   │");
  console.log("  └─────────────────────────────────────────────────────┘");
  console.log("");

  // Verify keeper and strategy are clean
  const keeperLeft = await usdt.balanceOf(deployer.address);
  const strategyLeft = await usdt.balanceOf(strategy.target);
  console.log("  Keeper USDT left:       ", fmt(keeperLeft), "(0 = clean)");
  console.log("  Strategy USDT left:     ", fmt(strategyLeft), "(0 = clean)");
  console.log("");
  console.log("  ⚠️  All amounts above are visible only because this is a demo.");
  console.log("     On-chain, all balances & shares are fully encrypted (FHE).");
  console.log("\n🎉 Demo complete!\n");
});
