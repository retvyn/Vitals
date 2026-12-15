import { Skeleton } from "@/components/ui/skeleton";
import { resolveNodeId } from "@/lib/format";
import type { NodeView } from "@/lib/types";
import { FleetEmptyState, type FleetEmptyProps } from "./FleetEmptyState";
import { NodeSpecimenCard } from "./NodeSpecimenCard";

export interface NodeCardGridProps {
  nodes: NodeView[];
  nowSec: number;
  loading: boolean;
  nodeCpuHistory?: Record<string, Array<number | null>>;
  onSelectNode: (node: NodeView) => void;
  emptyProps: FleetEmptyProps;
}

function NodeCardSkeleton() {
  return (
    <div className="geist-card flex flex-col justify-between p-5">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3.5 w-24" />
      </div>
      <div className="my-3 grid grid-cols-3 gap-4 border-y border-border/70 py-3.5">
        <div className="space-y-2">
          <Skeleton className="h-2.5 w-8" />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-2.5 w-full" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-2.5 w-8" />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-2.5 w-full" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-2.5 w-8" />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-2.5 w-full" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-3 w-12" />
      </div>
    </div>
  );
}

export function NodeCardGrid({
  nodes,
  nowSec,
  loading,
  onSelectNode,
  emptyProps,
}: NodeCardGridProps) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <NodeCardSkeleton key={idx} />
        ))}
      </div>
    );
  }

  if (nodes.length === 0) {
    return <FleetEmptyState {...emptyProps} />;
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {nodes.map((node) => {
        const nodeId = resolveNodeId(node);
        return (
          <NodeSpecimenCard
            key={nodeId}
            node={node}
            nowSec={nowSec}
            onSelect={onSelectNode}
          />
        );
      })}
    </div>
  );
}
