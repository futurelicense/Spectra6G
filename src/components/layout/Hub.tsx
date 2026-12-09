/** A combined page: several former modules shown as sections (?view=), each keeping its own inner tabs (?tab=). */
import { Suspense, type ComponentType, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Tabs } from "@/components/ui";
import { PageHeader } from "@/components/shared/widgets";
import { PageContainer } from "./AppShell";
import { EmbeddedContext } from "./embedded";

export interface HubView { id: string; label: string; C: ComponentType; tabs?: string[] }

export function Hub({ title, description, views, actions }: { title: string; description: ReactNode; views: HubView[]; actions?: ReactNode }) {
  const [sp, setSp] = useSearchParams();
  const requested = sp.get("view");
  const tab = sp.get("tab");
  // Inner pages sometimes reset the URL; infer the section from the inner tab when ?view= is missing.
  const view = views.find((v) => v.id === requested) ?? (tab ? views.find((v) => v.tabs?.includes(tab)) : undefined) ?? views[0];
  const select = (id: string) => setSp(id === views[0].id ? new URLSearchParams() : new URLSearchParams({ view: id }));
  const C = view.C;
  return (
    <PageContainer>
      <PageHeader title={title} description={description} actions={actions} />
      {views.length > 1 && <Tabs label={`${title} sections`} value={view.id} onChange={select} tabs={views.map((v) => ({ id: v.id, label: v.label }))} />}
      <div role="tabpanel" id={`panel-${view.id}`} aria-labelledby={`tab-${view.id}`}>
        <EmbeddedContext.Provider value={true}>
          <Suspense fallback={<div className="flex h-40 items-center justify-center text-sm text-muted" role="status"><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />Loading…</div>}>
            <C key={view.id} />
          </Suspense>
        </EmbeddedContext.Provider>
      </div>
    </PageContainer>
  );
}
