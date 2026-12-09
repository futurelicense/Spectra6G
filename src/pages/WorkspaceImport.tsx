import { MODE_LABELS } from "@/lib/modes";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileUp } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { Button, Callout, Card, Field, Input, KV } from "@/components/ui";
import { DataTable } from "@/components/shared/core";
import { useData, type Coll } from "@/store/data";
import { previewRestore, remapBackup, WORKSPACE_COLLECTIONS, type RestorePreview } from "@/lib/storage/backup";

export function useRestore() {
  const data = useData((s) => s.data);
  const commit = useData((s) => s.commit);
  const setActive = useData((s) => s.setActiveWorkspace);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const preview = (text: string): RestorePreview => {
    const existingIds = new Set<string>();
    for (const c of WORKSPACE_COLLECTIONS) for (const r of data[c as Coll] as { id: string }[]) existingIds.add(r.id);
    return previewRestore(text, data.workspaces.map((w) => w.id), existingIds);
  };
  /** Commit with copy-on-write: on any failure, previously committed collections are rolled back. */
  const commitRestore = (p: RestorePreview, strategy: "rename" | "merge", newName?: string): boolean => {
    if (!p.file) return false;
    const file = strategy === "rename" && (p.conflict.workspaceIdExists || p.conflict.recordIdConflicts > 0) ? remapBackup(p.file, newName) : p.file;
    const snapshot = Object.fromEntries(["workspaces", ...WORKSPACE_COLLECTIONS].map((c) => [c, useData.getState().data[c as Coll]]));
    const done: Coll[] = [];
    const rollback = () => { for (const c of done) commit(c, snapshot[c] as never); };
    const ws = file.workspace;
    const wsList = useData.getState().data.workspaces.filter((w) => w.id !== ws.id);
    if (!commit("workspaces", [...wsList, ws])) return false;
    done.push("workspaces");
    for (const c of WORKSPACE_COLLECTIONS) {
      const incoming = (file.collections[c] ?? []) as { id: string }[];
      if (!incoming.length) continue;
      const ids = new Set(incoming.map((r) => r.id));
      const cur = (useData.getState().data[c as Coll] as { id: string }[]).filter((r) => !ids.has(r.id));
      if (!commit(c as Coll, [...cur, ...incoming] as never)) {
        rollback();
        toast("error", `Restore failed while writing ${c}; prior data preserved.`);
        return false;
      }
      done.push(c as Coll);
    }
    setActive(ws.id);
    log("workspace.restored", ws.id, "ok", `${strategy}; ${Object.values(p.counts).reduce((a, b) => a + b.valid, 0)} records`);
    toast("success", `Restored workspace "${ws.name}"`);
    return true;
  };
  return { preview, commitRestore };
}

export function RestorePanel({ onDone }: { onDone?: () => void }) {
  const { preview, commitRestore } = useRestore();
  const [p, setP] = useState<RestorePreview | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setFileName(f.name);
    if (f.size > 8 * 1024 * 1024) { setP({ ok: false, errors: ["File exceeds 8 MB"], warnings: [], workspace: null, counts: {}, conflict: { workspaceIdExists: false, recordIdConflicts: 0 }, danglingReferences: [], file: null }); return; }
    const text = await f.text();
    const r = preview(text);
    setP(r);
    if (r.workspace) setNewName(`${r.workspace.name} (restored)`);
  };
  const hasConflict = !!p && (p.conflict.workspaceIdExists || p.conflict.recordIdConflicts > 0);
  return (
    <div className="space-y-4">
      <Field label="1. Select JSON backup" htmlFor="restore-file" hint="Only SPECTRA-6G workspace backups (schema version 2). Content is parsed as data; no code or HTML is executed.">
        <label htmlFor="restore-file" className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line p-4 text-sm hover:bg-subtle">
          <FileUp className="h-5 w-5 text-muted" aria-hidden />{fileName ?? "Choose a .json file…"}
        </label>
        <input id="restore-file" type="file" accept="application/json,.json" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
      </Field>
      {p && (
        <>
          <h3 className="text-sm font-semibold">2. Validation</h3>
          {p.errors.length > 0 && <Callout tone="critical" title="Backup rejected">{p.errors.join("; ")}</Callout>}
          {p.ok && p.workspace && (
            <>
              <KV items={[["Workspace", p.workspace.name], ["Mode", MODE_LABELS[p.workspace.mode] ?? p.workspace.mode], ["Exported", p.file?.exportedAt ?? "—"], ["Versions", Object.entries(p.file?.versions ?? {}).map(([k, v]) => `${k} ${v}`).join(", ")]]} />
              <DataTable caption="Record counts" rows={Object.entries(p.counts).map(([k, v]) => ({ id: k, collection: k, valid: v.valid, invalid: v.invalid }))} columns={[{ key: "collection", header: "Collection" }, { key: "valid", header: "Valid", align: "right" }, { key: "invalid", header: "Skipped", align: "right" }]} pageSize={30} dense />
              {p.warnings.map((w) => <Callout key={w} tone="warning">{w}</Callout>)}
              {p.danglingReferences.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-muted">Dangling references</summary><ul className="mt-1 list-disc pl-5">{p.danglingReferences.map((d) => <li key={d}>{d}</li>)}</ul></details>}
              <h3 className="text-sm font-semibold">3. Conflicts</h3>
              {hasConflict ? (
                <Callout tone="warning" title="Conflicts detected">
                  {p.conflict.workspaceIdExists && "A workspace with the same ID exists. "}{p.conflict.recordIdConflicts > 0 && `${p.conflict.recordIdConflicts} record ID(s) already exist. `}
                  Rename restores as a new workspace with consistently remapped IDs; Merge overwrites records with matching IDs.
                </Callout>
              ) : <Callout tone="success">No ID conflicts.</Callout>}
              {hasConflict && <Field label="New workspace name (rename)" htmlFor="restore-name"><Input id="restore-name" value={newName} onChange={(e) => setNewName(e.target.value)} /></Field>}
              <h3 className="text-sm font-semibold">4. Restore</h3>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => commitRestore(p, "rename", newName || undefined) && onDone?.()}>{hasConflict ? "Restore as new (rename)" : "Restore"}</Button>
                {hasConflict && <Button variant="outline" onClick={() => commitRestore(p, "merge") && onDone?.()}>Merge (overwrite matching IDs)</Button>}
                <Button variant="ghost" onClick={() => { setP(null); setFileName(null); }}>Cancel</Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

export default function WorkspaceImport() {
  const nav = useNavigate();
  return (
    <PageContainer className="max-w-4xl">
      <div><h1 className="text-xl font-semibold">Import workspace</h1><p className="mt-1 text-sm text-muted">Select JSON → validate → preview conflicts → restore. Prior data is preserved if anything fails.</p></div>
      <Card><RestorePanel onDone={() => nav("/dashboard")} /></Card>
    </PageContainer>
  );
}
