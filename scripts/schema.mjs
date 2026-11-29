// Regenerate documentation snapshots from the live schemas after build:tui.
import {writeFile} from 'node:fs/promises';
import {z} from 'zod';
import {commandSchema,responseSchema,eventSchema} from '../packages/tui/dist/ipc/messages.js';
for(const [name,schema]of Object.entries({command:commandSchema,response:responseSchema,event:eventSchema})){
 const json=z.toJSONSchema(schema,{target:'draft-2020-12',cycles:'ref'});
 json.$id=`urn:wash:ipc:v1:${name}`;
 json.description='WASH v1 framed IPC. Runtime additionally validates control characters, SSH target syntax, grid area and layout references.';
 await writeFile(new URL(`../packages/protocol/${name}.schema.json`,import.meta.url),JSON.stringify(json,null,2)+'\n');
}
