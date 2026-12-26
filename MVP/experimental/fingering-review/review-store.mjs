const open=()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open('play12-fingering-review-v1',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('imported',{keyPath:'id'});
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});
async function withStore(mode,fn){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('imported',mode);
    const request=fn(tx.objectStore('imported'));
    tx.oncomplete=()=>{db.close();resolve(request.result);};
    tx.onabort=tx.onerror=()=>{db.close();reject(tx.error??request.error);};
  });
}
export const importedReferences=()=>withStore('readonly',store=>store.getAll());
export const keepReference=(id,bundle)=>withStore('readwrite',store=>store.put({id,bundle}));
