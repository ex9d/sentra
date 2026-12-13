import { api } from "@renderer/api";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetHandle,
  SheetHeader,
  SheetTitle,
} from "@renderer/components/UI/dialogs/Sheet";
import { LuaHighlighter } from "@renderer/components/UI/specialized/LuaHighlighter";
import { cn } from "@renderer/lib/utils";
import {
  Box,
  Camera,
  ChevronDown,
  ChevronRight,
  Cloud,
  Cuboid,
  FileCode,
  Flame,
  Hash,
  Hexagon,
  Image,
  Layers,
  Lightbulb,
  Link,
  Sparkles,
  Tag,
  Volume2,
  Zap,
} from "lucide-react";
import React, { useEffect, useState } from "react";
interface Property {
  value: any;
  type: string;
}
interface Instance {
  class: string;
  referent: string;
  properties: {
    [name: string]: Property;
  };
  children: Instance[];
}
interface AssetHierarchyModalProps {
  isOpen: boolean;
  onClose: () => void;
  assetId: number | null;
  assetName: string;
}
const formatValue = (
  value: any,
  type: string,
  name: string,
): React.ReactNode => {
  if (value === null || value === undefined)
    return <span className="text-[var(--color-text-muted)]">null</span>;
  if (name === "Source" && typeof value === "string") {
    return (
      <LuaHighlighter
        code={value}
        className="w-full max-h-[400px] overflow-y-auto overflow-x-auto rounded border border-[var(--color-border)] bg-[var(--color-app-bg)]"
      />
    );
  }
  const parsedValue = value;
  if (typeof parsedValue === "object") {
    if ("X" in parsedValue && "Y" in parsedValue && "Z" in parsedValue) {
      if ("R00" in parsedValue) {
        return (
          <div className="flex flex-col gap-1 font-mono text-2xs">
            <div className="text-emerald-400">
              Pos: {Number(parsedValue.X).toFixed(3)},{" "}
              {Number(parsedValue.Y).toFixed(3)},{" "}
              {Number(parsedValue.Z).toFixed(3)}
            </div>
            <div className="text-[var(--color-text-muted)] text-3xs">
              R: [{Number(parsedValue.R00).toFixed(2)},{" "}
              {Number(parsedValue.R01).toFixed(2)},{" "}
              {Number(parsedValue.R02).toFixed(2)}]
            </div>
          </div>
        );
      } else {
        return (
          <span className="text-emerald-400 font-mono">
            {Number(parsedValue.X).toFixed(3)},{" "}
            {Number(parsedValue.Y).toFixed(3)},{" "}
            {Number(parsedValue.Z).toFixed(3)}
          </span>
        );
      }
    }
    if ("url" in parsedValue) {
      return (
        <span className="text-blue-400 underline break-all">
          {parsedValue.url}
        </span>
      );
    }
    return (
      <span className="text-[var(--color-text-secondary)] break-all">
        {JSON.stringify(parsedValue)}
      </span>
    );
  }
  if (type === "bool" || typeof value === "boolean") {
    return (
      <span className={value ? "text-green-400" : "text-red-400"}>
        {String(value)}
      </span>
    );
  }
  if (
    type === "int" ||
    type === "float" ||
    type === "double" ||
    typeof value === "number"
  ) {
    return <span className="text-yellow-400 font-mono">{String(value)}</span>;
  }
  return (
    <span className="text-[var(--color-text-secondary)] break-words">
      {String(value)}
    </span>
  );
};
const getIconForClass = (className: string) => {
  switch (className) {
    case "Folder":
      return <Layers size={14} className="text-yellow-500/80" />;
    case "Model":
      return <Cuboid size={14} className="text-indigo-400/80" />;
    case "Part":
    case "WedgePart":
    case "CornerWedgePart":
    case "TrussPart":
      return <Box size={14} className="text-blue-400/80" />;
    case "MeshPart":
    case "SpecialMesh":
      return <Hexagon size={14} className="text-purple-400/80" />;
    case "Decal":
    case "Texture":
      return <Image size={14} className="text-orange-400/80" />;
    case "PointLight":
    case "SpotLight":
    case "SurfaceLight":
      return <Lightbulb size={14} className="text-yellow-300" />;
    case "Attachment":
      return <Link size={14} className="text-green-400/80" />;
    case "Camera":
      return <Camera size={14} className="text-cyan-400/80" />;
    case "Sound":
      return <Volume2 size={14} className="text-pink-400/80" />;
    case "Script":
    case "LocalScript":
      return <FileCode size={14} className="text-emerald-400/80" />;
    case "Fire":
      return <Flame size={14} className="text-orange-500/80" />;
    case "Sparkles":
      return <Sparkles size={14} className="text-yellow-300/80" />;
    case "ParticleEmitter":
      return <Zap size={14} className="text-amber-400/80" />;
    case "Smoke":
      return <Cloud size={14} className="text-[var(--color-text-muted)]" />;
    case "Accessory":
      return <Tag size={14} className="text-teal-400/80" />;
    case "Vector3Value":
      return <Hash size={14} className="text-[var(--color-text-muted)]" />;
    default:
      return <Cuboid size={14} className="text-[var(--color-text-muted)]/80" />;
  }
};
const TreeItem = ({
  instance,
  depth = 0,
  selectedInstance,
  onSelect,
}: {
  instance: Instance;
  depth?: number;
  selectedInstance: Instance | null;
  onSelect: (inst: Instance) => void;
}) => {
  const [expanded, setExpanded] = useState(true);
  const hasChildren = instance.children.length > 0;
  const isSelected = selectedInstance === instance;
  return (
    <div className="flex flex-col">
      <div
        className={cn(
          "flex items-center gap-1.5 py-1 px-2 rounded cursor-pointer select-none transition-colors border border-transparent",
          isSelected
            ? "bg-[var(--accent-color-muted)]/20 border-[var(--accent-color)]/20 text-[var(--color-text-primary)]"
            : "hover:bg-[var(--color-surface-hover)]/50 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
        )}
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(instance);
        }}
      >
        <div
          className={cn(
            "p-0.5 rounded-sm hover:bg-[var(--color-surface)]/10 cursor-pointer",
            !hasChildren && "invisible",
          )}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(!expanded);
          }}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </div>

        {getIconForClass(instance.class)}

        <span className="text-xs font-medium truncate">
          {instance.properties.Name?.value || instance.class}
        </span>
      </div>

      {expanded && (
        <div>
          {instance.children.map((child, i) => (
            <TreeItem
              key={i}
              instance={child}
              depth={depth + 1}
              selectedInstance={selectedInstance}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
};
export const AssetHierarchyModal = ({
  isOpen,
  onClose,
  assetId,
  assetName,
}: AssetHierarchyModalProps) => {
  const [hierarchy, setHierarchy] = useState<Instance | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedInstance, setSelectedInstance] = useState<Instance | null>(
    null,
  );
  useEffect(() => {
    if (isOpen && assetId) {
      setLoading(true);
      setError(null);
      setSelectedInstance(null);
      api
        .getAssetHierarchy(assetId)
        .then((data: any) => {
          setHierarchy(data);
          if (data.children && data.children.length > 0) {
            setSelectedInstance(data.children[0]);
          } else {
            setSelectedInstance(data);
          }
        })
        .catch((err: any) => {
          console.error("Failed to load hierarchy:", err);
          const message =
            err.message?.replace("Error: ", "") ||
            "Failed to parse asset hierarchy";
          setError(message);
        })
        .finally(() => {
          setLoading(false);
        });
    } else {
      setHierarchy(null);
      setSelectedInstance(null);
    }
  }, [isOpen, assetId]);
  return (
    <Sheet isOpen={isOpen} onClose={onClose} className="items-center">
      <SheetContent className="h-full flex flex-col w-full sm:max-w-5xl mx-auto">
        <SheetHandle />
        <SheetHeader className="border-b border-[var(--color-border)] pb-4">
          <SheetTitle className="flex items-center gap-2">
            <Box className="text-[var(--accent-color-text)]" size={20} />
            Asset Hierarchy:{" "}
            <span className="text-[var(--color-text-secondary)] font-normal">
              {assetName}
            </span>
          </SheetTitle>
          <SheetClose />
        </SheetHeader>
        <SheetBody className="flex-1 flex min-h-0 p-0">
          {loading ? (
            <div className="flex items-center justify-center h-full w-full text-[var(--color-text-muted)]">
              <div className="flex flex-col items-center gap-3">
                <div className="w-6 h-6 border-2 border-[var(--accent-color)] border-t-transparent rounded-full animate-spin" />
                <span>Parsing RBXMX...</span>
              </div>
            </div>
          ) : error ? (
            <div className="flex items-center justify-center h-full w-full">
              <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-6 max-w-md text-center">
                <div className="text-red-400 font-medium mb-2">
                  Failed to load hierarchy
                </div>
                <div className="text-sm text-red-400/70">{error}</div>
              </div>
            </div>
          ) : hierarchy ? (
            <div className="flex w-full h-full">
              <div className="w-1/3 border-r border-[var(--color-border)] flex flex-col bg-[var(--color-app-bg)]/50">
                <div className="p-3 text-xs font-bold text-[var(--color-text-muted)] uppercase tracking-wider border-b border-[var(--color-border)]/50 bg-[var(--color-surface)]/20">
                  Explorer
                </div>
                <div className="flex-1 overflow-y-auto scrollbar-thin p-2">
                  {hierarchy.children.length > 0 ? (
                    hierarchy.children.map((child, i) => (
                      <TreeItem
                        key={i}
                        instance={child}
                        selectedInstance={selectedInstance}
                        onSelect={setSelectedInstance}
                      />
                    ))
                  ) : (
                    <div className="text-[var(--color-text-muted)] italic p-4 text-sm text-center">
                      Empty hierarchy
                    </div>
                  )}
                </div>
              </div>

              <div className="w-2/3 flex flex-col bg-[var(--color-surface)]/10">
                <div className="p-3 text-xs font-bold text-[var(--color-text-muted)] uppercase tracking-wider border-b border-[var(--color-border)]/50 bg-[var(--color-surface)]/20 flex justify-between items-center">
                  <span>Properties</span>
                  {selectedInstance && (
                    <span className="normal-case font-normal text-[var(--color-text-secondary)] bg-[var(--color-surface-hover)]/50 px-2 py-0.5 rounded">
                      {selectedInstance.class}
                    </span>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto scrollbar-thin">
                  {selectedInstance ? (
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[var(--color-surface)]/30 text-3xs text-[var(--color-text-muted)] font-medium uppercase sticky top-0 backdrop-blur-sm">
                        <tr>
                          <th className="px-4 py-2 w-1/3 border-b border-[var(--color-border)]/50">
                            Property
                          </th>
                          <th className="px-4 py-2 border-b border-[var(--color-border)]/50">
                            Value
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {Object.entries(selectedInstance.properties)
                          .sort(([a], [b]) => a.localeCompare(b))
                          .map(([name, prop]) => (
                            <tr
                              key={name}
                              className="hover:bg-[var(--color-surface)]/5 group transition-colors"
                            >
                              <td className="px-4 py-2 text-xs font-medium text-[var(--color-text-secondary)] group-hover:text-[var(--color-text-primary)] align-top pt-3">
                                {name}
                              </td>
                              <td className="px-4 py-2 text-xs align-top pt-3 pb-3 min-w-0">
                                <div className="min-w-0">
                                  {formatValue(prop.value, prop.type, name)}
                                </div>
                              </td>
                            </tr>
                          ))}
                        {Object.keys(selectedInstance.properties).length ===
                          0 && (
                          <tr>
                            <td
                              colSpan={2}
                              className="p-8 text-center text-[var(--color-text-muted)] italic text-sm"
                            >
                              No properties found
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  ) : (
                    <div className="flex items-center justify-center h-full text-[var(--color-text-muted)] text-sm">
                      Select an item to view properties
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
};
