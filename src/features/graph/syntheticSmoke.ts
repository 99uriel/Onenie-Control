import * as Crypto from "expo-crypto";
import { graphRequest } from "./client";

type DriveItem={id:string;name:string;folder?:object;size?:number};
async function folder(accessToken:string,parentId:string|undefined,name:string):Promise<DriveItem>{
  const base=parentId?`/me/drive/items/${parentId}`:"/me/drive/root";
  const children=await graphRequest<{value:DriveItem[]}>(accessToken,`${base}/children?$select=id,name,folder`);
  const found=children.value.find(x=>x.name===name&&x.folder);
  if(found)return found;
  return graphRequest<DriveItem>(accessToken,`${base}/children`,{method:"POST",body:JSON.stringify({name,folder:{},"@microsoft.graph.conflictBehavior":"fail"})});
}
export async function runSyntheticGraphSmoke(accessToken:string){
  // This test deliberately creates and retains its synthetic folder and file; no cleanup is performed.
  const me=await graphRequest<{id:string;displayName:string}>(accessToken,"/me?$select=id,displayName");
  const drive=await graphRequest<{id:string;driveType:string;quota?:{total?:number;used?:number}}>(accessToken,"/me/drive?$select=id,driveType,quota");
  const top=await folder(accessToken,undefined,"ONENIE CONTROL");
  const testFolder=await folder(accessToken,top.id,"_connectivity-test");
  const name=`onenie-synthetic-${Date.now()}.txt`;
  const source=`ONENIE CONTROL SYNTHETIC CONNECTIVITY CHECK\n${Crypto.randomUUID()}\n`;
  // The test payload is intentionally ASCII-only, so this is its exact UTF-8 byte sequence.
  const sourceBytes=Uint8Array.from(source,(character)=>character.charCodeAt(0));
  const localSha256=toHex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,sourceBytes));
  const uploaded=await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${testFolder.id}:/${encodeURIComponent(name)}:/content`,{method:"PUT",headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"text/plain; charset=utf-8"},body:source});
  if(!uploaded.ok)throw new Error(`Graph upload ${uploaded.status}: ${await uploaded.text()}`);
  const item=await uploaded.json() as DriveItem;
  const downloaded=await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${item.id}/content`,{headers:{Authorization:`Bearer ${accessToken}`}});
  if(!downloaded.ok)throw new Error(`Graph download ${downloaded.status}: ${await downloaded.text()}`);
  const returnedBytes=new Uint8Array(await downloaded.arrayBuffer());
  const downloadedSha256=toHex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,returnedBytes));
  const bytesMatch=sourceBytes.length===returnedBytes.length&&sourceBytes.every((value,index)=>value===returnedBytes[index]);
  return {account:me.displayName,driveType:drive.driveType,quota:drive.quota,name,itemId:item.id,bytes:sourceBytes.length,downloadedBytes:returnedBytes.length,localSha256,downloadedSha256,verified:bytesMatch&&localSha256===downloadedSha256};
}

function toHex(buffer:ArrayBuffer){return [...new Uint8Array(buffer)].map(value=>value.toString(16).padStart(2,"0")).join("");}
