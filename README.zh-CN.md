# stripe-1099k-reconcile

零依赖本地命令行工具：用整数分复式记账守恒校验（`借方 = 贷方`，残差 `$0.00`），将 **Stripe / Shopify Payments / PayPal / Amazon Seller Central V2 TSV** 导出报表与银行入账 CSV 及 **IRS Form 1099-K Box 1a** 自动对账桥接，精准抓出跨年/跨月在途打款（如 `12/30 → 1/3`）与非平台入账。

**0 字节上传，0 店铺 OAuth 授权，Node 18+ 断网即用。**

```bash
node bin/reconcile.mjs --bank checking.csv --box1a 7990.00 stripe.csv
npm test
```

需要网页版并直出 **4 页活公式 CPA Excel 工作底稿**（含 `1099-K Bridge`、`Clearing Journal`、`Payout Matching`、`Cleaned Ledger`）：[LocalStatement 1099-K & Payout Reconciler](https://localstatement.p3ngsam.com/reconcile/)。

> 免责声明：辅助记账工具，不构成税务/法律/CPA 建议。

## License

MIT
