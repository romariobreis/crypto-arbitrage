-- CreateTable
CREATE TABLE "opportunity_snapshots" (
    "id" TEXT NOT NULL,
    "pair" TEXT NOT NULL,
    "buy_exchange" TEXT NOT NULL,
    "sell_exchange" TEXT NOT NULL,
    "buy_ask" DOUBLE PRECISION NOT NULL,
    "sell_bid" DOUBLE PRECISION NOT NULL,
    "gross_spread_pct" DOUBLE PRECISION NOT NULL,
    "net_spread_pct" DOUBLE PRECISION NOT NULL,
    "net_profit_1k_usd" DOUBLE PRECISION NOT NULL,
    "executable" BOOLEAN NOT NULL,
    "infeasible_reason" TEXT,
    "common_networks" JSONB NOT NULL,
    "volume_buy_24h" DOUBLE PRECISION,
    "volume_sell_24h" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "opportunity_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "opportunity_snapshots_pair_buy_exchange_sell_exchange_creat_idx" ON "opportunity_snapshots"("pair", "buy_exchange", "sell_exchange", "created_at");
