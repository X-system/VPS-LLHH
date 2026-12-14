// Scope compiled SQL to this database connection. Only pass fixed SQL here,
// never user data. Rows and parameters are read anew on each invocation.
export function statementCache(db) {
  const statements=new Map();
  return sql=>{
    if(!statements.has(sql)){
      if(statements.size>=128)statements.delete(statements.keys().next().value);
      statements.set(sql,db.prepare(sql));
    }
    return statements.get(sql);
  };
}
