import { all, index, serialize, storage } from './share-storage'

/** Waiting shares and recent chats of one host go on as another's. */
export async function moveHostShares(fromHostId: string, toHostId: string): Promise<void> {
  if (!storage) {
    return
  }
  const moved = <T extends { hostId: string }>(item: T): T =>
    item.hostId === fromHostId ? { ...item, hostId: toHostId } : item
  await serialize(async (store) => {
    const chats = await index(store)
    if (chats.some(({ hostId }) => hostId === fromHostId)) {
      await store.write('index', JSON.stringify(chats.map(moved)))
    }
    for (const batch of await all(store)) {
      if (batch.target?.hostId === fromHostId || batch.intent?.hostId === fromHostId) {
        const { target, intent } = batch
        await store.write(
          batch.id,
          JSON.stringify({
            ...batch,
            target: target && moved(target),
            intent: intent && moved(intent)
          })
        )
      }
    }
  })
}
