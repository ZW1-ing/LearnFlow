interface MindMapNode {
  id?: string;
  label: string;
  children?: MindMapNode[];
}

interface Props {
  root: MindMapNode;
}

function Branch({ node, depth = 0 }: { node: MindMapNode; depth?: number }) {
  return (
    <li className={`mindmap-level-${depth}`}>
      <span>{node.label}</span>
      {node.children?.length ? (
        <ul>
          {node.children.map((child) => (
            <Branch key={child.id ?? child.label} node={child} depth={depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export default function MindMap({ root }: Props) {
  return (
    <ul className="mindmap" aria-label="知识点思维导图">
      <Branch node={root} />
    </ul>
  );
}
