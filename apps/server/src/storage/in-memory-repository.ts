export class InMemoryRepository<T extends { id: string }> {
  private readonly items = new Map<string, T>();

  get(id: string): T | undefined {
    const item = this.items.get(id);
    return item === undefined ? undefined : structuredClone(item);
  }

  list(): T[] {
    return [...this.items.values()].map((item) => structuredClone(item));
  }

  upsert(item: T): T {
    this.items.set(item.id, structuredClone(item));
    return structuredClone(item);
  }

  delete(id: string): boolean {
    return this.items.delete(id);
  }

  clear(): void {
    this.items.clear();
  }
}
