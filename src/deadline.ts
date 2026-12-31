/** Bound an asynchronous wait without claiming to cancel its underlying operation. */
export async function withinDeadline<T>(operation:Promise<T>,deadline:number):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([operation,new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>reject(new Error('Preservation timed out after 30 seconds')),Math.max(0,deadline-Date.now()));})]);}
 finally{if(timer)clearTimeout(timer);}
}
