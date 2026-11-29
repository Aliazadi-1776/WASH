import test from "node:test";
import assert from "node:assert/strict";
import {createTestRenderer} from "@opentui/core/testing";
import {SecretInput} from "./secret-input.js";
import {context} from "./controls.js";

test("password input masks typing/paste and keeps plaintext out of native selection and undo",async()=>{
 const ui=await createTestRenderer({width:60,height:10,kittyKeyboard:true});let invalid=0;
 const field=new SecretInput(context(ui.renderer),{width:50},()=>{},()=>invalid++);ui.renderer.root.add(field);field.focus();
 try{
  await ui.mockInput.pasteBracketedText("  café فارسی 🔑  \n");await ui.flush();
  assert.equal(field.secret(),"  café فارسی 🔑  ");assert.ok(!ui.captureCharFrame().includes("café"));assert.match(field.plainText,/^•+$/u);
  field.selectAll();assert.equal(field.getSelectedText(),"");assert.equal(field.undo(),false);
  await ui.mockInput.typeText("replacement");assert.equal(field.secret(),"replacement");
  ui.mockInput.pressBackspace();assert.equal(field.secret(),"replacemen");ui.mockInput.pressArrow("left");await ui.mockInput.typeText("X");assert.equal(field.secret(),"replacemeXn");
  field.clearSecret();field.insertText("x".repeat(1024));assert.equal(invalid,1);assert.equal(field.secret(),"");field.insertText("a\nb");assert.equal(invalid,2);
  field.insertText("done");field.clearSecret();assert.equal(field.plainText,"");assert.equal(field.secret(),"");
 }finally{await ui.dispose();}
});
