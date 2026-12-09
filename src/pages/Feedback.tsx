import { useState } from "react";
import { Download } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/shared/widgets";
import { Button, Callout, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { useData } from "@/store/data";
import { downloadBlob, nowIso } from "@/lib/util";

export default function Feedback() {
  const log = useData((s) => s.log);
  const [d, setD] = useState({ category: "usability", module: "", summary: "", details: "", includeContext: true });
  const [done, setDone] = useState(false);
  const valid = d.summary.trim().length >= 5;
  const exportFb = () => {
    const ctx = d.includeContext ? { userAgent: navigator.userAgent, url: location.pathname, at: nowIso(), app: "SPECTRA-6G 2.0.0" } : null;
    downloadBlob(JSON.stringify({ format: "spectra-6g-feedback", version: 1, feedback: { ...d, summary: d.summary.trim(), details: d.details.trim() }, context: ctx }, null, 2), `spectra6g-feedback-${nowIso().slice(0, 19).replace(/:/g, "")}.json`, "application/json");
    log("feedback.exported", null, "ok", d.category);
    setDone(true);
  };
  return (
    <PageContainer>
      <PageHeader title="Feedback" description="Feedback is exported as a local JSON file — nothing is sent anywhere. Share the file through your own channel." />
      <Card title="Your feedback" className="max-w-2xl">
        <div className="space-y-3">
          <Field label="Category" htmlFor="fb-c"><Select id="fb-c" value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })}><option value="usability">Usability</option><option value="bug">Bug</option><option value="methodology">Methodology</option><option value="data">Data</option><option value="feature">Feature request</option></Select></Field>
          <Field label="Page (optional)" htmlFor="fb-m"><Input id="fb-m" value={d.module} onChange={(e) => setD({ ...d, module: e.target.value })} placeholder="e.g. Optimize" /></Field>
          <Field label="Summary *" htmlFor="fb-s" error={!valid && d.summary ? "At least 5 characters" : null}><Input id="fb-s" value={d.summary} onChange={(e) => setD({ ...d, summary: e.target.value })} /></Field>
          <Field label="Details" htmlFor="fb-d"><Textarea id="fb-d" value={d.details} onChange={(e) => setD({ ...d, details: e.target.value })} rows={6} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-spectrum" checked={d.includeContext} onChange={(e) => setD({ ...d, includeContext: e.target.checked })} />Include browser and page context (no workspace data)</label>
          <Button disabled={!valid} onClick={exportFb}><Download className="h-4 w-4" />Export feedback JSON</Button>
          {done && <Callout tone="success">Feedback file downloaded.</Callout>}
        </div>
      </Card>
    </PageContainer>
  );
}
