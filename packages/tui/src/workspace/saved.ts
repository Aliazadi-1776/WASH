import { randomUUID } from "node:crypto";
import type { Workspace } from "./workspace.js";
import type { LayoutNode } from "./layout.js";
import type { SavedLayout } from "../ipc/settings.js";
export function snapshot(group: Workspace, name: string): SavedLayout {
    const panes = [...group.panes.values()].map(pane => {
        if (!pane.connection)
            throw new Error("Connect every pane before saving this layout.");
        return { id: pane.id, connection: { ...pane.connection, id: randomUUID(), name: pane.connection.target, auth: pane.connection.auth ?? "auto", group: "", favorite: false } };
    });
    return { id: randomUUID(), name, focused: group.focused, tree: structuredClone(group.layout), panes };
}
export function remapTree(tree: LayoutNode, ids: Map<number, number>): LayoutNode {
    if (tree.type === "pane") {
        const pane = ids.get(tree.pane);
        if (pane === undefined)
            throw new Error("Saved layout references an unknown pane.");
        return { type: "pane", pane };
    }
    return { ...tree, id: randomUUID(), first: remapTree(tree.first, ids), second: remapTree(tree.second, ids) };
}
