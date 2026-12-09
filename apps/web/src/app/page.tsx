import { LandingShowcase } from '@/components/LandingShowcase';
import { computeStage2Benchmark } from '@/lib/stage2Benchmark';

export default function VaultGuardLandingPage() {
  const benchmark = computeStage2Benchmark();
  const mcpEndpointUrl =
    process.env['NEXT_PUBLIC_MCP_PUBLIC_URL']?.trim() || 'http://localhost:4001/mcp';

  return <LandingShowcase benchmark={benchmark} mcpEndpointUrl={mcpEndpointUrl} />;
}
