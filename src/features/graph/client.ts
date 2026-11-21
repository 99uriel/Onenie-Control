export interface GraphDriveItem { id: string; name: string; size?: number; eTag?: string; }
export interface GraphClient {
  getCapacity(): Promise<{ total?: number; used?: number }>;
  uploadSynthetic(folderPath: string, name: string, bytes: Uint8Array): Promise<GraphDriveItem>;
  download(itemId: string): Promise<Uint8Array>;
}
export async function graphRequest<T>(accessToken:string,path:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(`https://graph.microsoft.com/v1.0${path}`,{...init,headers:{Authorization:`Bearer ${accessToken}`,...(init.body?{"Content-Type":"application/json"}:{}),...init.headers}});
  if(!response.ok)throw new Error(`Microsoft Graph ${response.status}: ${await response.text()}`);
  return response.json() as Promise<T>;
}
