import { task } from "hardhat/config";

/**
 * Demo Hardhat task — deploys the full ConfidentialVault stack and runs a
 * deposit + redeem cycle with encrypted amounts.
 *
 * Usage:
 *   npx hardhat vault-demo --network localhost
 *   npx hardhat vault-demo --network sepolia
 */
task("vault-demo", "Deploy ConfidentialVault stack and run a deposit/redeem demo", async (_taskArgs, hre) => {
  const { ethers, fhevm: fhevmPlugin } = hre;
  await fhevmPlugin.initializeCLIApi();

  const [deployer, alice] = await ethers.getSigners();
  console.log("\n🏦  ConfidentialVault — End-to-End Demo");
  console.log("═══════════════════════════════════════════════");
  console.log("Deployer:", deployer.address);
  console.log("Alice:   ", alice.address);

  // ════════════════════════════════════════════════════════════════════════
  // 0. Fund Alice with gas
  // ════════════════════════════════════════════════════════════════════════
  console.log("\n⏳ Step 0 — Sending 0.001 ETH to Alice for gas...");
  const fundTx = await deployer.sendTransaction({
    to: alice.address,
    value: ethers.parseEther("0.001"),
  });
  await fundTx.wait();
  console.log("✅ Alice funded with 0.001 ETH — tx:", fundTx.hash);

  // ════════════════════════════════════════════════════════════════════════
  // 1. Deploy MockUSDT
  // ════════════════════════════════════════════════════════════════════════
  console.log("\n⏳ Step 1 — Deploying MockUSDT...");
  const MockUSDT = await ethers.getContractFactory("MockUSDT");
  const usdt = await MockUSDT.deploy();
  await usdt.waitForDeployment();
  console.log("✅ MockUSDT deployed at:", usdt.target);

  // ════════════════════════════════════════════════════════════════════════
  // 2. Deploy CUSDTWrapper (confidential wrapper)
  // ════════════════════════════════════════════════════════════════════════
  console.log("\n⏳ Step 2 — Deploying CUSDTWrapper...");
  const CUSDTWrapper = await ethers.getContractFactory("CUSDTWrapper");
  const cUsdt = await CUSDTWrapper.deploy(usdt.target);
  await cUsdt.waitForDeployment();
  console.log("✅ CUSDTWrapper (cUSDT) deployed at:", cUsdt.target);

  // ════════════════════════════════════════════════════════════════════════
  // 3. Deploy ConfidentialVault
  // ════════════════════════════════════════════════════════════════════════
  console.log("\n⏳ Step 3 — Deploying ConfidentialVault...");
  const Vault = await ethers.getContractFactory("ConfidentialVault");
  const vault = await Vault.deploy(cUsdt.target, "Agora Vault Share", "avUSDT", "");
  await vault.waitForDeployment();
  console.log("✅ ConfidentialVault deployed at:", vault.target);
  console.log("   asset()        →", await vault.asset());
  console.log("   exchangeRate() →", await vault.exchangeRate(), "(1e18 = 1:1)");

  // ════════════════════════════════════════════════════════════════════════
  // 4. Mint & Wrap USDT → cUSDT for Alice
  // ════════════════════════════════════════════════════════════════════════
  const AMOUNT = 100_000_000n; // 100 USDT (6 decimals)
  console.log("\n⏳ Step 4 — Mint 100 USDT for Alice, approve & wrap into cUSDT...");
  const mintTx = await usdt.mint(alice.address, AMOUNT);
  await mintTx.wait();
  console.log("   ✅ Minted 100 USDT to Alice");

  const approveTx = await usdt.connect(alice).approve(cUsdt.target, AMOUNT);
  await approveTx.wait();
  console.log("   ✅ Alice approved CUSDTWrapper");

  const wrapTx = await cUsdt.connect(alice).wrap(alice.address, AMOUNT);
  await wrapTx.wait();
  console.log("✅ Alice now holds 100 cUSDT (encrypted)");

  // ════════════════════════════════════════════════════════════════════════
  // 5. Set vault as operator on cUSDT (so vault can pull cAssets)
  // ════════════════════════════════════════════════════════════════════════
  const FOREVER = (1n << 48n) - 1n;
  console.log("\n⏳ Step 5 — Alice sets vault as operator on cUSDT...");
  const opTx = await cUsdt.connect(alice).setOperator(vault.target, FOREVER);
  await opTx.wait();
  console.log("✅ Vault is now operator for Alice on cUSDT");

  // ════════════════════════════════════════════════════════════════════════
  // 6. Deposit 100 cUSDT into vault → receive 100 avUSDT shares
  // ════════════════════════════════════════════════════════════════════════
  console.log("\n⏳ Step 6 — Alice deposits 100 cUSDT into the vault...");
  const depositEnc = await fhevmPlugin
    .createEncryptedInput(vault.target.toString(), alice.address)
    .add64(AMOUNT)
    .encrypt();

  const depositTx = await vault
    .connect(alice)
    ["confidentialDeposit(bytes32,bytes,address)"](
      depositEnc.handles[0],
      depositEnc.inputProof,
      alice.address,
    );
  await depositTx.wait();
  console.log("✅ Deposit confirmed — tx:", depositTx.hash);

  // ════════════════════════════════════════════════════════════════════════
  // 7. Redeem 50 avUSDT shares → receive 50 cUSDT back
  // ════════════════════════════════════════════════════════════════════════
  const REDEEM_AMOUNT = 50_000_000n; // 50 USDT
  console.log("\n⏳ Step 7 — Alice redeems 50 vault shares...");
  const redeemEnc = await fhevmPlugin
    .createEncryptedInput(vault.target.toString(), alice.address)
    .add64(REDEEM_AMOUNT)
    .encrypt();

  const redeemTx = await vault
    .connect(alice)
    ["confidentialRedeem(bytes32,bytes,address,address)"](
      redeemEnc.handles[0],
      redeemEnc.inputProof,
      alice.address,
      alice.address,
    );
  await redeemTx.wait();
  console.log("✅ Redeem confirmed — tx:", redeemTx.hash);

  // ════════════════════════════════════════════════════════════════════════
  // 8. Summary
  // ════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════");
  console.log("📋  Demo Summary");
  console.log("═══════════════════════════════════════════════");
  console.log("MockUSDT:          ", usdt.target.toString());
  console.log("CUSDTWrapper:      ", cUsdt.target.toString());
  console.log("ConfidentialVault:  ", vault.target.toString());
  console.log("");
  console.log("Alice deposited:    100 cUSDT → received 100 avUSDT shares");
  console.log("Alice redeemed:      50 avUSDT → received  50 cUSDT back");
  console.log("Alice remaining:     50 avUSDT shares (encrypted)");
  console.log("");
  console.log("⚠️  All amounts above are visible only because this is a demo.");
  console.log("   On-chain, balances are fully encrypted (FHE) — no plaintext leaks.");
  console.log("\n🎉 Demo complete!\n");
});
