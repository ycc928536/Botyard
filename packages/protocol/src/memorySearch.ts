// Keep path and identifier case intact when deciding whether two facts are identical.
export function factKey(text:string) {
  return text.trim().normalize("NFC").replace(/[。]+$/u,"").trimEnd();
}

export function inMemoryScope(text:string,project?:string) {
  const scope=text.match(/^(?:- (?:\d{4}-\d{2}-\d{2} )?)?\[项目：(.+?)\] /u);
  return !scope || scope[1]===project;
}

function terms(text:string) {
  const tokens=new Set<string>();
  for(const word of text.toLowerCase().match(/[a-z0-9]+|\p{Script=Han}+/gu) ?? []) {
    if (/^[a-z0-9]/.test(word)) {
      if(word.length>1) tokens.add(word);
    } else {
      for(let i=1;i<word.length;i++) tokens.add(word.slice(i-1,i+1));
    }
  }
  return tokens;
}

/** Local term overlap with inverse document frequency. Preserve input order on ties. */
export function rankFacts<T>(rows:T[],query:string,body:(row:T)=>string) {
  const needle=query.trim().toLowerCase();
  const keys=terms(needle.slice(-4000));
  const counts=new Map<string,number>();
  const docs=rows.map(row=>{
    const text=body(row).toLowerCase();
    const hits=[...terms(text)].filter(key=>keys.has(key));
    for(const key of hits) counts.set(key,(counts.get(key) ?? 0)+1);
    return {row,hits,exact:!!needle && text.includes(needle)};
  });
  return docs.map(({row,hits,exact})=>({
    row,exact,score:hits.reduce((sum,key)=>sum+Math.log(1+rows.length/counts.get(key)!),0)
  })).sort((a,b)=>Number(b.exact)-Number(a.exact) || b.score-a.score);
}
