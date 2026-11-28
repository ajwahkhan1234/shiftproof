require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config({ path: __dirname + "/.env" });

const key = process.env.DEPLOYER_KEY;
module.exports = {
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun", viaIR: true } },
  networks: {
    fuji: { url: process.env.FUJI_RPC_URL || "https://api.avax-test.network/ext/bc/C/rpc", chainId: 43113, accounts: key ? [key] : [] },
    baseSepolia: { url: process.env.BASE_RPC_URL || "https://sepolia.base.org", chainId: 84532, accounts: key ? [key] : [] },
  },
  etherscan: {
    apiKey: { fuji: "snowtrace", baseSepolia: process.env.ETHERSCAN_API_KEY || "blockscout" },
    customChains: [
      { network: "fuji", chainId: 43113,
        urls: { apiURL: "https://api.routescan.io/v2/network/testnet/evm/43113/etherscan", browserURL: "https://testnet.snowtrace.io" } },
      { network: "baseSepolia", chainId: 84532,
      urls: { apiURL: "https://base-sepolia.blockscout.com/api", browserURL: "https://base-sepolia.blockscout.com" } },
    ],
  },
  sourcify: { enabled: false },
};
