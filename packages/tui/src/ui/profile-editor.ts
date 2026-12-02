import { BoxRenderable, TextRenderable, InputRenderable, InputRenderableEvents, SelectRenderable, type CliRenderer, type KeyEvent } from "@opentui/core";
import { randomUUID } from "node:crypto";
import { profileSchema, type Profile } from "../ipc/settings.js";
import type { Connection } from "./connection-form.js";
import { context, palette } from "./controls.js";
import {SecretInput} from "./secret-input.js";
/** Password drafts are masked and sent transiently to the OS vault, never to config. */
export class ProfileEditor {
    readonly root: BoxRenderable;
    readonly inputs: InputRenderable[];
    readonly password:SecretInput;
    private forgetButton:TextRenderable;
    private credential:string|undefined;
    private forget=false;
    private auth: SelectRenderable;
    private favorite: SelectRenderable;
    private error: TextRenderable;
    private title: TextRenderable;
    private id = "";
    private busy = false;
    constructor(private renderer: CliRenderer, private save: (profile: Profile, connect: boolean,password?:string,forget?:boolean) => Promise<void>, private cancel: () => void) {
        const ctx = context(renderer);
        this.root = new BoxRenderable(ctx, { id: "profile-editor", position: "absolute", zIndex: 80, width: 72, height: 21, border: true, borderColor: palette.rule, backgroundColor: palette.ink, visible: false });
        this.title = new TextRenderable(ctx, { left: 1, top: 0, position: "absolute", height: 1, fg: palette.text, content: "Save a server", selectable: false });
        this.root.add(this.title);
        const fields = [["Name", "Work server", 96], ["Host / SSH alias", "user@host or SSH alias", 512], ["Username", "Optional", 256], ["Port", "SSH config / 22", 5], ["SSH key path", "Optional", 4096], ["SSH config path", "Optional · default ~/.ssh/config", 4096], ["Group", "Optional", 96]] as const;
        this.inputs = fields.map(([label, placeholder, maxLength], i) => {
            this.root.add(new TextRenderable(ctx, { left: 1, top: 2 + i, position: "absolute", width: 18, height: 1, content: label, fg: palette.muted, selectable: false }));
            const input = new InputRenderable(ctx, { id: `profile-field-${i}`, left: 20, top: 2 + i, position: "absolute", width: 48, maxLength, placeholder, textColor: palette.text, backgroundColor: palette.surface, focusedBackgroundColor: "#1a222b" });
            input.on(InputRenderableEvents.ENTER, () => { void this.commit(false); });
            this.root.add(input);
            return input;
        });
        for(const input of this.inputs)input.placeholderColor=palette.muted;
        this.root.add(new TextRenderable(ctx,{position:"absolute",left:1,top:9,width:18,height:1,content:"Password (save)",fg:palette.muted,selectable:false}));
        this.password=new SecretInput(ctx,{id:"profile-password",position:"absolute",left:20,top:9,width:48,placeholder:"Enter once · saved in OS credential vault",textColor:palette.text,backgroundColor:palette.surface,focusedBackgroundColor:palette.active,placeholderColor:palette.muted},()=>{if(this.password.hasSecret){this.auth.setSelectedIndex(3);this.forget=false;this.password.placeholder=this.credential?"Password saved · leave blank to keep it":"Enter once · saved in OS credential vault";}},()=>{this.error.content="Password: at most 1023 UTF-8 bytes; no control characters.";});
        this.password.on(InputRenderableEvents.ENTER,()=>{void this.commit(false);});this.root.add(this.password);
        this.root.add(new TextRenderable(ctx, { left: 1, top: 10, position: "absolute", height: 1, content: "Authentication", fg: palette.muted, selectable: false }));
        this.auth = new SelectRenderable(ctx, { id: "profile-auth", left: 20, top: 10, position: "absolute", width: 48, height: 1, showDescription: false, options: [{ name: "Automatic · SSH config / agent", description: "", value: "auto" }, { name: "Key file · choose a key path above", description: "", value: "key" }, { name: "SSH agent", description: "", value: "agent" }, { name: "Password · enter once above to save", description: "", value: "password" }], textColor: palette.text, selectedTextColor: palette.amber, backgroundColor: palette.surface, selectedBackgroundColor: palette.surface, onMouseDown: e => { if (e.button === 0) {
                e.stopPropagation();
                this.auth.focus();
                this.auth.setSelectedIndex((this.auth.getSelectedIndex() + 1) % 4);
            } } });
        this.root.add(this.auth);
        this.favorite = new SelectRenderable(ctx, { id: "profile-favorite", left: 20, top: 12, position: "absolute", width: 48, height: 1, showDescription: false, options: [{ name: "☆ Normal server", description: "", value: false }, { name: "★ Favorite", description: "", value: true }], textColor: palette.text, selectedTextColor: palette.amber, backgroundColor: palette.surface, selectedBackgroundColor: palette.surface, onMouseDown: e => { if (e.button === 0) {
                e.stopPropagation();
                this.favorite.focus();
                this.favorite.setSelectedIndex(1 - this.favorite.getSelectedIndex());
            } } });
        this.root.add(this.favorite);
        this.forgetButton=new TextRenderable(ctx,{id:"profile-forget-password",position:"absolute",left:20,top:13,height:1,content:" Forget saved password · Ctrl+Shift+Del ",fg:palette.muted,visible:false,selectable:false,onMouseDown:e=>{if(e.button===0){e.stopPropagation();this.forgetPassword();}}});this.root.add(this.forgetButton);
        for (const [id, label, left, run] of [["save", " Save ", 20, () => { void this.commit(false); }], ["connect", " Save & connect ", 29, () => { void this.commit(true); }], ["cancel", " Cancel ", 48, cancel]] as const) {
            this.root.add(new TextRenderable(ctx, { id: `profile-${id}`, position: "absolute", top: 14, left, height: 1, content: label, fg: id === "save" ? palette.ink : palette.text, bg: id === "save" ? palette.amber : palette.surface, selectable: false, onMouseUp: e => { if (e.button === 0) {
                    e.stopPropagation();
                    run();
                } }, onMouseDown: e => e.stopPropagation() }));
        }
        this.error = new TextRenderable(ctx, { id: "profile-error", position: "absolute", left: 1, top: 16, width: 68, height: 2, fg: palette.amber, selectable: false });
        this.root.add(this.error);
        this.root.add(new TextRenderable(ctx, { position: "absolute", left: 1, top: 18, height: 1, fg: palette.muted, content: "Tab fields · ↑↓ options · Enter save · F5 save/connect · Esc back", selectable: false }));
    }
    show(connection?: Connection, profile?: Profile): void {
        this.id = profile?.id ?? randomUUID();
        this.credential=profile?.credential;this.forget=false;this.password.clearSecret();this.password.placeholder=this.credential?"Password saved · leave blank to keep it":"Enter once · saved in OS credential vault";this.forgetButton.visible=!!this.credential;
        this.busy = false;
        this.title.content = profile ? "Edit server" : "Save a server";
        const value = profile ?? connection;
        const values = [profile?.name ?? connection?.target ?? "", value?.target ?? "", value?.user ?? "", value?.port === undefined ? "" : String(value.port), value?.identity ?? "", value?.config ?? "", profile?.group ?? ""];
        this.inputs.forEach((input, i) => { input.value = values[i]!; });
        this.auth.setSelectedIndex(["auto", "key", "agent", "password"].indexOf(value?.auth ?? "auto"));
        this.favorite.setSelectedIndex(profile?.favorite ? 1 : 0);
        this.error.content = "";
        this.root.visible = true;
        this.resize();
        this.inputs[0]!.focus();
    }
    hide(): void { this.password.clearSecret();this.root.visible = false; }
    resize(): void { const width = Math.max(34, Math.min(72, this.renderer.width - 2)); this.root.width = width; this.root.left = Math.max(0, Math.floor((this.renderer.width - width) / 2)); this.root.top = Math.max(2, Math.floor((this.renderer.height - 21) / 2)); for (const input of this.inputs)
        input.width = Math.max(10, width - 23); this.password.width=this.auth.width = this.favorite.width = Math.max(10, width - 23); this.error.width = width - 4; }
    handleKey(key: KeyEvent): boolean {
        if (!this.root.visible)
            return false;
        const controls = [...this.inputs,this.password, this.auth, this.favorite];
        if(this.busy){key.preventDefault();key.stopPropagation();return true;}
        if(key.ctrl&&key.shift&&key.name==="delete"){this.forgetPassword();}
        else if((key.name==="return"&&key.ctrl)||key.name==="f5"){void this.commit(true);}
        else if (key.name === "tab") {
            const i = controls.findIndex(c => c.focused);
            controls[(i + (key.shift ? -1 : 1) + controls.length) % controls.length]!.focus();
        }
        else if (key.name === "escape") {
            if (!this.busy)
                this.cancel();
        }
        else if (key.name === "return" && (this.auth.focused || this.favorite.focused)) {
            void this.commit(false);
        }
        else
            return false;
        key.preventDefault();
        key.stopPropagation();
        return true;
    }
    private async commit(connect: boolean): Promise<void> {
        if (this.busy)
            return;
        const value = this.inputs.map(input => input.value.trim()), port = value[3]!;
        if (port && !/^\d+$/u.test(port)) {
            this.error.content = "Port must be a number between 1 and 65535.";
            return;
        }
        const profile = { id: this.id, name: value[0], target: value[1], ...(value[2] ? { user: value[2] } : {}), ...(port ? { port: Number(port) } : {}), ...(value[4] ? { identity: value[4] } : {}), ...(value[5] ? { config: value[5] } : {}),...(this.credential?{credential:this.credential}:{}), group: value[6], auth: this.auth.getSelectedOption()?.value as string, favorite: !!this.favorite.getSelectedOption()?.value };
        const parsed = profileSchema.safeParse(profile);
        if (!parsed.success) {
            this.error.content = parsed.error.issues[0]?.message ?? "Check the server settings.";
            return;
        }
        if (profile.auth === "key" && !profile.identity) {
            this.error.content = "Choose an SSH key path for key authentication.";
            return;
        }
        this.busy = true;
        this.error.content = this.password.hasSecret?"Saving securely… Unlock the desktop keyring if prompted.":"Saving…";
        try {
            await this.save(parsed.data, connect,this.password.hasSecret?this.password.secret():undefined,this.forget);
            this.hide();
        }
        catch (error) {
            this.error.content = error instanceof Error ? error.message : "Could not save the server.";
        }
        finally {
            this.busy = false;
        }
    }
    private forgetPassword():void{if(this.busy||!this.credential)return;this.forget=true;this.password.clearSecret();this.password.placeholder="Will be removed when you Save";this.error.content="Save to forget the stored password. SSH will ask each time.";}
}
