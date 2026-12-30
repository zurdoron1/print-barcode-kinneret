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
  compareSetsNewestFirst,
  exportFileName,
  formatSetDate,
  isBarcodeSet,
  readMemberCount,
} from "../export-xml";

const PAGE = 100;
const CONCURRENCY = 4;
const LABEL_APP_URL = "https://barcode-labels-app.zurdoron.workers.dev/";
const LABEL_APP_ORIGIN = "https://barcode-labels-app.zurdoron.workers.dev";
const HANDOFF_WAIT_MS = 20000;

type SetRow = {
  id?: string;
  name?: string;
  link?: string;
  created_date?: string;
  number_of_members?: unknown;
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
  labelAppBlocked = false;
  readonly labelAppUrl = LABEL_APP_URL;
  private pageSub?: Subscription;
  private exportToken = 0;
  private loadToken = 0;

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
    this.loadToken += 1;
  }

  get selected(): AlmaSet | undefined {
    return this.sets.find((set) => set.id === this.selectedId);
  }

  setDate(set: AlmaSet): string {
    return formatSetDate(set);
  }

  openLabelApp(): void {
    const popup = window.open(this.labelAppUrl, "_blank");
    this.labelAppBlocked = !popup;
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
    const token = ++this.loadToken;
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
          const id = setId(row);
          if (!id) continue;
          sets.push({
            id,
            name: row.name || id,
            memberCount: readMemberCount(row.number_of_members),
            createdDate: String(row.created_date ?? ""),
          });
        }
        total = Number(page?.total_record_count ?? sets.length);
        if (rows.length === 0) break;
        offset += rows.length;
      }
      if (token !== this.loadToken) return;
      this.sets = sets.filter(
        (set) => isBarcodeSet(set.name) || set.id === this.selectedId,
      );
      this.sets.sort(compareSetsNewestFirst);
      this.applyFilter();
      await this.fillMemberCounts(token);
    } catch (reason) {
      if (token === this.loadToken) {
        this.error = messageOf(reason, "לא ניתן לקרוא את רשימת הסטים מאלמה.");
      }
    } finally {
      if (token === this.loadToken) this.loadingSets = false;
    }
  }

  private async fillMemberCounts(token: number): Promise<void> {
    await mapPool(this.sets, CONCURRENCY, async (set) => {
      if (token !== this.loadToken) return;
      try {
        const page = await firstValueFrom(
          this.rest.call({
            url: `/almaws/v1/conf/sets/${encodeURIComponent(set.id)}/members`,
            queryParams: { limit: 1, offset: 0 },
          }),
        );
        const total = readMemberCount(page?.total_record_count);
        if (total != null) set.memberCount = total;
      } catch {
        // Keep the count from the set list when the members call fails.
      }
    });
    if (token !== this.loadToken) return;
    this.sets = this.sets
      .filter((set) => set.memberCount !== 0)
      .sort(compareSetsNewestFirst);
    if (this.selectedId && !this.sets.some((set) => set.id === this.selectedId)) {
      this.selectedId = "";
    }
    if (!this.selectedId && this.sets.length === 1) this.selectedId = this.sets[0]!.id;
    this.applyFilter();
  }

  async exportSelected(): Promise<void> {
    const set = this.selected;
    if (!set || this.exporting) return;
    const token = ++this.exportToken;
    const popup = window.open("about:blank", "_blank");
    this.exporting = true;
    this.error = "";
    this.result = "";
    this.labelAppBlocked = false;
    try {
      const members = await this.loadMembers(set.id, token);
      if (token !== this.exportToken) {
        popup?.close();
        return;
      }
      if (members.length === 0) {
        popup?.close();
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
      if (token !== this.exportToken) {
        popup?.close();
        return;
      }
      if (items.length === 0) {
        popup?.close();
        this.error = "לא הצלחתי לקרוא אף פריט מהסט.";
        return;
      }
      const order = new Map(members.map((member, index) => [member.id, index]));
      items.sort(
        (a, b) =>
          (order.get(a.item_data?.pid ?? "") ?? 0) -
          (order.get(b.item_data?.pid ?? "") ?? 0),
      );
      const xml = buildPrintoutXml(items);
      const fileName = exportFileName(set.name, set.id);
      downloadXml(xml, fileName);
      const loaded = await this.handXmlToLabelApp(popup, xml, fileName, token);
      if (token !== this.exportToken) return;
      if (!popup || popup.closed) this.labelAppBlocked = true;
      const loadedText = loaded
        ? `הקובץ ירד ונטען בתוכנת המדבקות עם ${items.length} פריטים.`
        : `הקובץ ירד עם ${items.length} פריטים. בתוכנת המדבקות לוחצים על טעינת קובץ XML ובוחרים את הקובץ שירד.`;
      this.result =
        failed.length === 0
          ? loadedText
          : `${loadedText} ${failed.length} פריטים לא נקראו.`;
      if (failed.length > 0) this.alert.error(this.result);
      else this.alert.success(this.result);
    } catch (reason) {
      popup?.close();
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

  private handXmlToLabelApp(
    popup: Window | null,
    xml: string,
    fileName: string,
    token: number,
  ): Promise<boolean> {
    if (!popup || popup.closed) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (loaded: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(loaded);
      };
      const onMessage = (event: MessageEvent) => {
        if (token !== this.exportToken || event.source !== popup) return;
        if (event.origin !== LABEL_APP_ORIGIN) return;
        const type =
          event.data && typeof event.data === "object" && "type" in event.data
            ? String((event.data as { type?: unknown }).type ?? "")
            : "";
        if (type === "barcode-labels-ready") {
          popup.postMessage(
            { type: "barcode-labels-xml", xml, fileName },
            LABEL_APP_ORIGIN,
          );
        } else if (type === "barcode-labels-loaded") {
          finish(true);
        } else if (type === "barcode-labels-error") {
          finish(false);
        }
      };
      window.addEventListener("message", onMessage);
      const timer = window.setTimeout(() => finish(false), HANDOFF_WAIT_MS);
      try {
        popup.location.href = `${this.labelAppUrl}#from-alma`;
      } catch {
        finish(false);
      }
    });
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

function setId(row: SetRow): string {
  if (row.id) return String(row.id);
  const link = row.link?.trim() ?? "";
  const match = link.match(/\/sets\/([^/?#]+)/);
  return match?.[1] ?? "";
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
