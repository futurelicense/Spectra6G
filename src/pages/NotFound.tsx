import { Link, useLocation } from "react-router-dom";
import { PageContainer } from "@/components/layout/AppShell";
import { Button } from "@/components/ui";
import { EmptyState } from "@/components/shared/core";

export default function NotFound() {
  const loc = useLocation();
  return (
    <PageContainer>
      <EmptyState title="Page not found" description={<>No module is registered at <span className="num">{loc.pathname}</span>.</>} action={<><Link to="/dashboard"><Button>Go to dashboard</Button></Link><Link to="/help"><Button variant="outline">Documentation</Button></Link></>} />
    </PageContainer>
  );
}
