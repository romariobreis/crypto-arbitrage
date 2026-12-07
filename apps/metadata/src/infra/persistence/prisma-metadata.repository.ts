import { type ExchangeMetadataSnapshot, NetworkMetadataSchema } from '@arb/contracts';
import { type PrismaClient } from '@arb/database';
import { type ExchangeId } from '@arb/domain';
import { type MetadataRepositoryPort } from '../../domain/ports/metadata-repository.port.js';

const UPSERT_BATCH_SIZE = 50;

export class PrismaMetadataRepository implements MetadataRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  async upsertExchangeMetadata(
    exchange: ExchangeId,
    snapshots: readonly ExchangeMetadataSnapshot[],
  ): Promise<void> {
    if (snapshots.length === 0) {
      return;
    }

    const coins = snapshots.map((snapshot) => snapshot.coin);

    for (let i = 0; i < snapshots.length; i += UPSERT_BATCH_SIZE) {
      const batch = snapshots.slice(i, i + UPSERT_BATCH_SIZE);
      await this.prisma.$transaction(
        batch.map((snapshot) =>
          this.prisma.exchangeCoinMetadata.upsert({
            where: {
              exchange_coin: {
                exchange,
                coin: snapshot.coin,
              },
            },
            create: {
              exchange,
              coin: snapshot.coin,
              takerFeeRate: snapshot.takerFeeRate,
              networks: snapshot.networks,
              estimated: snapshot.estimated,
            },
            update: {
              takerFeeRate: snapshot.takerFeeRate,
              networks: snapshot.networks,
              estimated: snapshot.estimated,
            },
          }),
        ),
      );
    }

    await this.prisma.exchangeCoinMetadata.deleteMany({
      where: {
        exchange,
        coin: { notIn: coins },
      },
    });
  }

  async findByExchange(exchange: ExchangeId): Promise<ExchangeMetadataSnapshot[]> {
    const rows = await this.prisma.exchangeCoinMetadata.findMany({
      where: { exchange },
    });

    return rows.map((row) => ({
      exchange,
      coin: row.coin,
      takerFeeRate: row.takerFeeRate,
      estimated: row.estimated,
      networks: NetworkMetadataSchema.array().parse(row.networks),
      updatedAtMs: row.updatedAt.getTime(),
    }));
  }
}
