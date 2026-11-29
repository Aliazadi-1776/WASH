import { BoxRenderable, TextRenderable, InputRenderable, InputRenderableEvents, SelectRenderable, SelectRenderableEvents, type CliRenderer, type KeyEvent } from "@opentui/core";
import { randomUUID } from "node:crypto";
import { EngineClient } from "../ipc/client.js";
import type { AppConfig, Profile, SavedLayout } from "../ipc/settings.js";
import type { Connection } from "./connection-form.js";
import { ProfileEditor } from "./profile-editor.js";
import { RenameDialog } from "./rename-dialog.js";
import { ActionMenu, context, palette } from "./controls.js";
export function connectionOf(profile: Profile): Connection {
    const { target, port, user, identity, config, auth,credential } = profile;
    return { target, auth, ...(port === undefined ? {} : { port }), ...(user ? { user } : {}), ...(identity ? { identity } : {}), ...(config ? { config } : {}),...(credential?{credential}:{}) };
}
interface Actions {
    connect: (connection: Connection, newTab: boolean) => Promise<void>;
    snapshot: (name: string) => SavedLayout;
    restore: (layout: SavedLayout) => Promise<void>;
    changed: () => void;
    focus: () => void;
    focusSaved:()=>void;
    notify: (message: string) => void;
}
/** Owns the saved library, editor and confirmations; never owns SSH sessions. */
export class ServerLibrary {
    readonly root: BoxRenderable;
    readonly editor: ProfileEditor;
    readonly inputs: InputRenderable[];
    readonly overlays: BoxRenderable[];
    private list: SelectRenderable;
    private filter: InputRenderable;
    private heading: TextRenderable;
    private empty: TextRenderable;
    private mode: "servers" | "layouts" = "servers";
    private config: AppConfig = { version: 1, profiles: [], layouts: [] };
    private visible = false;
    private rowMenu: ActionMenu;
    private tools: ActionMenu;
    private question: BoxRenderable;
    private shade: BoxRenderable;
    private questionText: TextRenderable;
    private answer: (() => Promise<void>) | undefined;
    private naming: RenameDialog;
    private nameAction: ((value: string) => Promise<void>) | undefined;
    private clickedId = "";
    private clickedAt = 0;
    private busy = false;
    get profiles(): readonly Profile[] { return this.config.profiles; }
    get layouts(): readonly SavedLayout[] { return this.config.layouts; }
    get width(): number { return this.visible && this.renderer.width >= 76 ? 28 : 0; }
    get modal(): boolean { return this.editor.root.visible || this.question.visible || this.naming.root.visible; }
    constructor(private renderer: CliRenderer, private client: EngineClient, private actions: Actions) {
        const ctx = context(renderer);
        this.root = new BoxRenderable(ctx, { id: "server-library", position: "absolute", zIndex: 20, left: 0, top: 2, width: 27, height: 20, border: ["right"], borderColor: palette.rule, backgroundColor: palette.surface, visible: false });
        this.heading = new TextRenderable(ctx, { position: "absolute", left: 1, top: 0, height: 1, content: "Servers", fg: palette.text, attributes: 1, selectable: false });
        this.root.add(this.heading);
        this.root.add(new TextRenderable(ctx,{id:"server-hide",position:"absolute",left:23,top:0,width:3,height:1,content:" × ",fg:palette.muted,selectable:false,onMouseDown:e=>{if(e.button===0){e.stopPropagation();this.hide();}}}));
        this.filter = new InputRenderable(ctx, { id: "server-search", position: "absolute", left: 1, top: 2, width: 24, placeholder: "Search servers…", textColor: palette.text, backgroundColor: palette.ink, maxLength: 96 });
        this.root.add(this.filter);
        this.filter.placeholderColor=palette.muted;
        this.filter.on(InputRenderableEvents.INPUT, () => this.refresh());
        this.filter.on(InputRenderableEvents.ENTER, () => this.open());
        this.list = new SelectRenderable(ctx, { id: "server-list", position: "absolute", left: 1, top: 4, width: 24, height: 8, options: [], showDescription: false, showScrollIndicator: true, textColor: palette.text, selectedTextColor: palette.amber, backgroundColor: palette.surface, selectedBackgroundColor: "#1a222b", onMouseDown: e => {
                if (e.button !== 0 && e.button !== 2)
                    return;
                e.stopPropagation();
                this.list.focus();
                // Select centers its current option; map the clicked visible row to that offset.
                const index = this.list.getSelectedIndex() + e.y - this.list.y - this.selectedRow();
                this.list.setSelectedIndex(Math.max(0, Math.min(this.list.options.length - 1, index)));
                const id = String(this.list.getSelectedOption()?.value ?? "");
                if (e.button === 2) {
                    this.rowMenu.show(e.x, e.y, this.renderer.width, this.renderer.height);
                    return;
                }
                const now = Date.now();
                if (id && id === this.clickedId && now - this.clickedAt < 400)
                    this.open();
                this.clickedId = id;
                this.clickedAt = now;
            } });
        this.root.add(this.list);
        this.list.on(SelectRenderableEvents.ITEM_SELECTED, () => this.open());
        this.empty = new TextRenderable(ctx, { id: "server-empty", position: "absolute", left: 1, top: 5, width: 24, height: 4, fg: palette.muted, content: "No saved servers yet.\nAdd one or import SSH config.", selectable: false });
        this.root.add(this.empty);
        const buttons = [["open", " Open ", 1, () => this.open()], ["add", " Add ", 9, () => this.add()], ["more", " More ", 16, () => this.tools.show(1, Math.max(2, this.renderer.height - 18), this.renderer.width, this.renderer.height)]] as const;
        for (const [id, label, left, run] of buttons)
            this.root.add(new TextRenderable(ctx, { id: `server-${id}`, position: "absolute", left, top: 0, height: 1, content: label, fg: palette.amber, selectable: false, onMouseDown: e => { if (e.button === 0) {
                    e.stopPropagation();
                    run();
                } } }));
        this.root.add(new TextRenderable(ctx, { id: "server-hint", position: "absolute", left: 1, top: 0, width: 24, height: 2, content: "Enter / double click: open\nRight click: edit / delete", fg: palette.muted, selectable: false }));
        this.shade = new BoxRenderable(ctx, { id: "library-shade", position: "absolute", left: 0, top: 0, width: "100%", height: "100%", zIndex: 70, visible: false, backgroundColor: "#0b0d1080", onMouseDown: event => { event.stopPropagation(); this.focusModal(); }, onMouseUp: event => event.stopPropagation(), onMouseScroll: event => event.stopPropagation() });
        this.editor = new ProfileEditor(renderer, async (profile, connect,password,forget) => { this.config = await client.saveProfile(profile,password,forget); const saved=this.config.profiles.find(p=>p.id===profile.id)!;this.visible = true; this.editor.hide(); this.refresh(); this.actions.changed();this.actions.notify(password!==undefined?"Server saved. Password remembered.":forget?"Server saved. Password forgotten.":"Server saved."); if (connect)
            await actions.connect(connectionOf(saved), true);
        else
            actions.focusSaved(); }, () => { this.editor.hide(); this.shade.visible = false; actions.focus(); });
        this.rowMenu = new ActionMenu(renderer, [
            { label: "Open in a new tab", run: () => this.open(true) },
            { label: "Open in focused pane", run: () => this.open(false) },
            { label: "Edit / rename", run: () => this.edit() },
            { label: "Duplicate server", run: () => this.duplicate() },
            { label: "Toggle favorite", run: () => { void this.favorite(); } },
            { label: "Delete saved item", run: () => this.remove() },
        ], "server-menu");
        this.tools = new ActionMenu(renderer, [
            { label: "Show servers", run: () => this.switchMode("servers") },
            { label: "Import ~/.ssh/config", run: () => { void this.importSsh(); } },
            { label: "Import another SSH config…", run: () => this.askName("SSH config file path", "", async (path) => this.importSsh(path)) },
            { label: "Show saved layouts", run: () => this.switchMode("layouts") },
            { label: "Save current layout…", run: () => this.askName("Save current layout", "Workspace", async (name) => { this.config = await client.saveLayout(actions.snapshot(name)); this.switchMode("layouts"); actions.notify("Layout saved. Open it to start fresh SSH sessions."); }) },
            { label: "Hide sidebar", run: () => this.toggle() },
        ], "server-tools");
        this.question = new BoxRenderable(ctx, { id: "library-confirm", position: "absolute", zIndex: 110, width: 68, height: 15, border: true, borderColor: palette.rule, backgroundColor: palette.surface, visible: false, focusable: true });
        this.questionText = new TextRenderable(ctx, { id: "library-question", position: "absolute", left: 1, top: 0, width: 64, height: 10, fg: palette.text, selectable: false });
        this.question.add(this.questionText);
        for (const [id, label, left, run] of [["yes", " Continue ", 1, () => { void this.confirm(); }], ["no", " Cancel ", 16, () => this.cancelQuestion()]] as const)
            this.question.add(new TextRenderable(ctx, { id: `library-${id}`, position: "absolute", left, top: 11, height: 1, content: label, fg: id === "yes" ? palette.ink : palette.text, bg: id === "yes" ? palette.amber : palette.ink, selectable: false, onMouseDown: e => e.stopPropagation(), onMouseUp: e => { if (e.button === 0) {
                    e.stopPropagation();
                    run();
                } } }));
        this.naming = new RenameDialog(renderer, value => { this.shade.visible = false; const action = this.nameAction; this.nameAction = undefined; if (action)
            void action(value).catch(error => actions.notify(message(error))); actions.focus(); }, () => { this.naming.hide(); this.shade.visible = false; actions.focus(); }, "library-name");
        this.overlays = [this.shade, this.editor.root, this.rowMenu.root, this.tools.root, this.question, this.naming.root];
        this.inputs = [this.filter, ...this.editor.inputs,this.editor.password];
    }
    async initialize(): Promise<void> { try {
        this.config = await this.client.getConfig();
        this.visible = !!(this.config.profiles.length || this.config.layouts.length);
        this.refresh();
        this.actions.changed();
    }
    catch (error) {
        this.actions.notify(message(error));
    } }
    showServers():void{this.switchMode("servers");}
    focusList():void{this.list.focus();}
    showLayouts():void{this.switchMode("layouts");}
    importDefault():Promise<void>{return this.importSsh();}
    chooseImport():void{this.askName("SSH config file path","",async path=>this.importSsh(path));}
    saveWorkspace():void{this.askName("Save current layout","Workspace",async name=>{this.config=await this.client.saveLayout(this.actions.snapshot(name));this.switchMode("layouts");this.actions.notify("Layout saved. Open it to start fresh SSH sessions.");});}
    editSelected():void{this.edit();}
    deleteSelected():void{this.remove();}
    duplicateSelected():void{this.duplicate();}
    favoriteSelected():Promise<void>{return this.favorite();}
    toggle(): void { this.visible = !this.visible; this.resize(); this.actions.changed(); if (this.width)
        this.filter.focus();
    else
        this.actions.focus(); }
    hide():void{this.visible=false;this.hideMenus();this.resize();this.actions.changed();this.actions.focus();}
    add(connection?: Connection): void { this.editor.show(connection); this.shade.visible = true; }
    resize(): void {
        this.root.visible = this.visible;
        this.root.height = Math.max(1, this.renderer.height - 3);
        this.list.height = Math.max(1, this.renderer.height - 12);
        for (const child of this.root.getChildren()) {
            if (child.id?.startsWith("server-") && ["server-open", "server-add", "server-more"].includes(child.id))
                child.top = Math.max(6, this.renderer.height - 8);
            if (child.id === "server-hint")
                child.top = Math.max(7, this.renderer.height - 6);
        }
        this.editor.resize();
        this.question.left = Math.max(0, Math.floor((this.renderer.width - 68) / 2));
        this.question.top = Math.max(2, Math.floor((this.renderer.height - 15) / 2));
        this.shade.visible = this.modal;
    }
    handleKey(key: KeyEvent): boolean {
        if(this.rowMenu.handleKey(key)||this.tools.handleKey(key))return true;
        if (this.question.visible) {
            key.preventDefault();
            key.stopPropagation();
            if (key.name === "escape" || key.name === "n")
                this.cancelQuestion();
            else if (key.name === "return" || key.name === "y")
                void this.confirm();
            return true;
        }
        if (this.naming.root.visible) {
            if (key.name === "escape") {
                key.preventDefault();
                key.stopPropagation();
                this.naming.hide();
                this.shade.visible = false;
                this.actions.focus();
                return true;
            }
            return false;
        }
        if (this.editor.root.visible)
            return this.editor.handleKey(key);
        if(this.list.focused&&!key.ctrl&&!key.meta&&(key.name==="f2"||key.name==="delete"||key.name==="space")){
            key.preventDefault();key.stopPropagation();if(key.name==="f2")this.edit();else if(key.name==="delete")this.remove();else void this.favorite();return true;
        }
        if ((this.filter.focused || this.list.focused) && key.name === "tab") {
            key.preventDefault();
            key.stopPropagation();
            if (this.filter.focused)
                this.list.focus();
            else
                this.filter.focus();
            return true;
        }
        if (this.root.visible && (this.filter.focused || this.list.focused) && key.name === "escape") {
            key.preventDefault();
            key.stopPropagation();
            this.hide();
            return true;
        }
        if ((this.rowMenu.root.visible || this.tools.root.visible) && key.name === "escape") {
            this.hideMenus();
            key.preventDefault();
            key.stopPropagation();
            return true;
        }
        return false;
    }
    hideMenus(): void { this.rowMenu.hide(); this.tools.hide(); }
    private selectedRow(): number {
        const selected = this.list.getSelectedIndex(), height = Math.max(1, this.list.height);
        const offset = Math.max(0, Math.min(selected - Math.floor(height / 2), this.list.options.length - height));
        return selected - offset;
    }
    private refresh(): void {
        const previous = this.list.getSelectedOption()?.value, query = this.filter.value.toLocaleLowerCase();
        this.heading.content = this.mode === "servers" ? "Servers" : "Saved layouts";
        this.filter.placeholder = this.mode === "servers" ? "Search servers…" : "Search layouts…";
        const options = this.mode === "servers" ? [...this.config.profiles].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.group.localeCompare(b.group) || a.name.localeCompare(b.name)).filter(p => `${p.name} ${p.target} ${p.group}`.toLocaleLowerCase().includes(query)).map(p => ({ name: `${p.favorite ? "★ " : ""}${p.group ? p.group + " / " : ""}${p.name}`, description: p.target, value: p.id })) : this.config.layouts.filter(l => l.name.toLocaleLowerCase().includes(query)).map(l => ({ name: l.name, description: `${l.panes.length} panes`, value: l.id }));
        this.list.options = options;
        const index = options.findIndex(o => o.value === previous);
        if (index >= 0)
            this.list.setSelectedIndex(index);
        this.empty.visible = !options.length;
        this.empty.content = query ? "No matches." : this.mode === "servers" ? "No saved servers yet.\nAdd one or import SSH config." : "No saved layouts yet.\nMore → Save current layout.";
        this.resize();
    }
    private switchMode(mode: "servers" | "layouts"): void { this.mode = mode; this.visible = true; this.filter.value = ""; this.refresh(); this.actions.changed(); this.list.focus(); }
    private selectedProfile(): Profile | undefined { const id = this.list.getSelectedOption()?.value; return this.mode === "servers" ? this.config.profiles.find(p => p.id === id) : undefined; }
    private selectedLayout(): SavedLayout | undefined { const id = this.list.getSelectedOption()?.value; return this.mode === "layouts" ? this.config.layouts.find(p => p.id === id) : undefined; }
    private open(newTab = true): void { const profile = this.selectedProfile(), layout = this.selectedLayout(); if (profile)
        void this.actions.connect(connectionOf(profile), newTab).then(()=>{if(!this.modal&&this.list.focused&&this.selectedProfile()?.id===profile.id)this.actions.focus();}).catch(error => this.actions.notify(message(error)));
    else if (layout)
        void this.actions.restore(layout).catch(error => this.actions.notify(message(error))); }
    private edit(): void { const profile = this.selectedProfile(), layout = this.selectedLayout(); if (profile) {
        this.editor.show(undefined, profile);
        this.shade.visible = true;
    }
    else if (layout)
        this.askName("Rename saved layout", layout.name, async (name) => { this.config = await this.client.saveLayout({ ...layout, name }); this.refresh(); }); }
    private duplicate(): void { const profile = this.selectedProfile(); if (profile) {
        this.editor.show(undefined, { ...profile, id: randomUUID(), credential:undefined,name: `${profile.name.slice(0, 86)} copy` });
        this.shade.visible = true;
    }
    else
        this.actions.notify("Choose a server to duplicate."); }
    private async favorite(): Promise<void> { const profile = this.selectedProfile(); if (profile)
        try {
            this.config = await this.client.saveProfile({ ...profile, favorite: !profile.favorite });
            this.refresh();
        }
        catch (error) {
            this.actions.notify(message(error));
        } }
    private remove(): void { const profile = this.selectedProfile(), layout = this.selectedLayout(); if (profile || layout)
        this.ask(`Delete saved ${profile ? "server" : "layout"} “${(profile ?? layout)!.name}”?\n\nRunning SSH sessions stay open.`, async () => { this.config = profile ? await this.client.deleteProfile(profile.id) : await this.client.deleteLayout(layout!.id); this.refresh(); }); }
    private async importSsh(path?: string): Promise<void> {
        try {
            const report = await this.client.importSsh(path);
            if (!report.entries.length) {
                this.actions.notify("No literal Host aliases found in this SSH config.");
                return;
            }
            const profiles: Profile[] = report.entries.map(e => ({ id: randomUUID(), name: e.alias, target: e.alias, ...(e.config ? { config: e.config } : {}), auth: "auto", group: "SSH config", favorite: false }));
            const preview = report.entries.slice(0, 6).map(e => e.alias).join(", ");
            this.ask(`Import ${profiles.length} SSH aliases?\n\n${preview}${profiles.length > 6 ? ", …" : ""}\n\nExisting aliases are skipped. SSH config stays unchanged.${report.warnings.length ? "\nSome tokenized Includes were skipped." : ""}`, async () => { const before = this.config.profiles.length; this.config = await this.client.importProfiles(profiles); this.switchMode("servers"); this.actions.notify(`Imported ${this.config.profiles.length - before} servers.`); });
        }
        catch (error) {
            this.actions.notify(message(error));
        }
    }
    private ask(text: string, action: () => Promise<void>): void { this.answer = action; this.questionText.content = text; this.question.visible = true; this.resize(); this.question.focus(); }
    private async confirm(): Promise<void> { if (this.busy)
        return; this.busy = true; try {
        await this.answer?.();
        this.question.visible = false;
        this.shade.visible = false;
        this.answer = undefined;
        this.actions.focus();
    }
    catch (error) {
        this.questionText.content = message(error) + "\n\nCancel to return, or retry.";
    }
    finally {
        this.busy = false;
    } }
    private cancelQuestion(): void { if (this.busy)
        return; this.question.visible = false; this.shade.visible = false; this.answer = undefined; this.actions.focus(); }
    private askName(title: string, value: string, action: (value: string) => Promise<void>): void { this.nameAction = action; this.naming.show(value, title); this.shade.visible = true; }
    private focusModal(): void { if (this.question.visible)
        this.question.focus();
    else if (this.editor.root.visible)
        this.editor.inputs[0]!.focus();
    else if (this.naming.root.visible)
        this.naming.focus(); }
}
function message(error: unknown): string { return error instanceof Error ? error.message : "The action could not be completed."; }
