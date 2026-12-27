import { Component, OnDestroy, OnInit } from "@angular/core";
import {
  AlertService,
  CloudAppEventsService,
  CloudAppRestService,
  EntityType,
} from "@exlibris/exl-cloudapp-angular-lib";
import { Subscription, firstValueFrom } from "rxjs";
import {
  AlmaItem,
  AlmaSet,
  almaPath,
  buildPrintoutXml,
  exportFileName,
} from "../export-xml";

const PAGE = 100;
const CONCURRENCY = 4;

type SetRow = {
  id?: string;
  name?: string;
  number_of_members?: { value?: string } | string;
};

@Component({
  selector: "app-main",
  templateUrl: "./main.component.html",
  styleUrls: ["./main.component.scss"],
})
export class MainComponent implements OnInit, OnDestroy {
  sets: AlmaSet[] = [];
  filtered: AlmaSet[] = [];
  query = "";
  selectedId = "";
  loadingSets = false;
  exporting = false;
  progress = "";
  error = "";
  result = "";
  private pageSub?: Subscription;
  private exportToken = 0;

  constructor(
    private rest: CloudAppRestService,
    private events: CloudAppEventsService,
    private alert: AlertService,
  ) {}

  ngOnInit(): void {
    this.pageSub = this.events.entities$.subscribe((entities) => {
      const set = (entities ?? []).find((entity) => entity.type === EntityType.SET);
      if (set?.id) this.selectedId = set.id;
    });
    void this.loadSets();
  }

  ngOnDestroy(): void {
    this.pageSub?.unsubscribe();
    this.exportToken += 1;
  }

  get selected(): AlmaSet | undefined {
    return this.sets.find((set) => set.id === this.selectedId);
  }

  applyFilter(): void {
    const needle = this.query.trim().toLowerCase();
    this.filtered = needle
      ? this.sets.filter((set) => set.name.toLowerCase().includes(needle))
      : this.sets;
    if (this.selectedId && !this.filtered.some((set) => set.id === this.selectedId)) {
      const current = this.sets.find((set) => set.id === this.selectedId);
      if (current) this.filtered = [current, ...this.filtered];
    }
  }

  async loadSets(): Promise<void> {
    this.loadingSets = true;
    this.error = "";
    try {
      const sets: AlmaSet[] = [];
      let offset = 0;
      let total = Infinity;
      while (offset < total) {
        const page = await firstValueFrom(
          this.rest.call({
            url: "/almaws/v1/conf/sets",
            queryParams: { content_type: "ITEM", limit: PAGE, offset },
          }),
        );
        const rows: SetRow[] = page?.set ?? [];
        for (const row of rows) {
          if (!row.id) continue;
          sets.push({
            id: String(row.id),
            name: row.name || String(row.id),
            memberCount: memberCount(row.number_of_members),
          });
        }
        total = Number(page?.total_record_count ?? sets.length);
        if (rows.length === 0) break;
        offset += rows.length;
      }
      sets.sort((a, b) => a.name.localeCompare(b.name, "he"));
      this.sets = sets;
      this.applyFilter();
      if (!this.selectedId && sets.length === 1) this.selectedId = sets[0]!.id;
    } catch (reason) {
      this.error = messageOf(reason, "לא ניתן לקרוא את רשימת הסטים מאלמה.");
    } finally {
      this.loadingSets = false;
    }
  }

  async exportSelected(): Promise<void> {
    const set = this.selected;
    if (!set || this.exporting) return;
    const token = ++this.exportToken;
    this.exporting = true;
    this.error = "";
    this.result = "";
    try {
      const members = await this.loadMembers(set.id, token);
      if (token !== this.exportToken) return;
      if (members.length === 0) {
        this.error = "הסט ריק.";
        return;
      }
      const items: AlmaItem[] = [];
      const failed: string[] = [];
      let done = 0;
      await mapPool(members, CONCURRENCY, async (member) => {
        if (token !== this.exportToken) return;
        try {
          const item = await this.loadItem(member);
          items.push(item);
        } catch {
          failed.push(member.description || member.id);
        } finally {
          done += 1;
          if (token === this.exportToken) {
            this.progress = `קורא פריט ${done} מתוך ${members.length}`;
          }
        }
      });
      if (token !== this.exportToken) return;
      if (items.length === 0) {
        this.error = "לא הצלחתי לקרוא אף פריט מהסט.";
        return;
      }
      const order = new Map(members.map((member, index) => [member.id, index]));
      items.sort(
        (a, b) =>
          (order.get(a.item_data?.pid ?? "") ?? 0) -
          (order.get(b.item_data?.pid ?? "") ?? 0),
      );
      downloadXml(buildPrintoutXml(items), exportFileName(set.name, set.id));
      this.result =
        failed.length === 0
          ? `הקובץ ירד עם ${items.length} פריטים.`
          : `הקובץ ירד עם ${items.length} פריטים. ${failed.length} פריטים לא נקראו.`;
      if (failed.length > 0) this.alert.error(this.result);
      else this.alert.success(this.result);
    } catch (reason) {
      if (token === this.exportToken) {
        this.error = messageOf(reason, "הייצוא נכשל.");
      }
    } finally {
      if (token === this.exportToken) {
        this.exporting = false;
        this.progress = "";
      }
    }
  }

  private async loadMembers(
    setId: string,
    token: number,
  ): Promise<{ id: string; description: string; link: string }[]> {
    const members: { id: string; description: string; link: string }[] = [];
    let offset = 0;
    let total = Infinity;
    while (offset < total) {
      if (token !== this.exportToken) return members;
      this.progress = `קורא את חברי הסט (${members.length})`;
      const page = await firstValueFrom(
        this.rest.call({
          url: `/almaws/v1/conf/sets/${encodeURIComponent(setId)}/members`,
          queryParams: { limit: PAGE, offset },
        }),
      );
      const rows: { id?: string; description?: string; link?: string }[] =
        page?.member ?? [];
      for (const row of rows) {
        if (!row.id || !row.link) continue;
        members.push({
          id: String(row.id),
          description: row.description || String(row.id),
          link: row.link,
        });
      }
      total = Number(page?.total_record_count ?? members.length);
      if (rows.length === 0) break;
      offset += rows.length;
    }
    return members;
  }

  private async loadItem(member: {
    id: string;
    link: string;
  }): Promise<AlmaItem> {
    const path = almaPath(member.link);
    if (!path.includes("/items/")) {
      throw new Error("member is not a physical item");
    }
    return firstValueFrom(
      this.rest.call({
        url: path,
        queryParams: { view: "label" },
      }),
    );
  }
}

function memberCount(value: SetRow["number_of_members"]): number {
  if (typeof value === "string") return Number(value) || 0;
  return Number(value?.value ?? 0) || 0;
}

function messageOf(reason: unknown, fallback: string): string {
  if (reason && typeof reason === "object" && "message" in reason) {
    const message = String((reason as { message?: string }).message ?? "").trim();
    if (message) return message;
  }
  return fallback;
}

async function mapPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index]!);
    }
  });
  await Promise.all(runners);
}

function downloadXml(xml: string, filename: string): void {
  const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
