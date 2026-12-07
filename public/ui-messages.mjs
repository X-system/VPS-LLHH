const exact=new Map([['ok','操作成功'],['success','操作成功'],['done','操作完成'],['completed','操作完成'],['saved','保存成功'],['saved successfully','保存成功'],['updated successfully','更新成功'],['copied','已复制'],['copied successfully','已复制'],['failed','操作失败，请查看诊断记录'],['not found','请求地址已失效，请刷新页面'],['unauthorized','登录已失效，请重新登录'],['forbidden','没有执行此操作的权限']]);
export function userMessage(value){
 const text=String(value?.message??value??'').trim();if(!text)return'操作未完成，请查看诊断记录';
 if(exact.has(text.toLowerCase()))return exact.get(text.toLowerCase());
 if(/^(?:HTTP\s*)?(?:401|403)(?:\b|$)/i.test(text))return /401/.test(text)?'登录已失效，请重新登录':'没有执行此操作的权限';
 if(/^(?:HTTP\s*)?429(?:\b|$)|too many requests|rate limit/i.test(text))return'操作过于频繁，请稍后再试';
 if(/^(?:HTTP\s*)?5\d\d(?:\b|$)/i.test(text))return'服务器暂时无法处理请求，请稍后查看当前进度';
 if(/writeText|clipboard/i.test(text))return'浏览器未允许自动复制，请手动复制选中的内容';
 if(/Cannot (?:read|set) properties|is not (?:a function|defined)|ReferenceError|SyntaxError|TypeError/i.test(text))return'页面运行异常，请刷新后重试；仍有问题时查看诊断记录';
 if(/[\u3400-\u9fff]/.test(text))return text.replace(/^(?:Error|TypeError|RangeError):\s*/,'');
 if(/CERT_HAS_EXPIRED|certificate has expired|ERR_CERT_DATE_INVALID/i.test(text))return'证书已过期，请续期后重试';
 if(/certificate|ERR_CERT|TLS|SSL/i.test(text))return'加密连接验证失败，请检查证书和访问地址';
 if(/EADDRINUSE|address already in use|port.*already.*use/i.test(text))return'端口已被占用，请选择其他端口';
 if(/ENOSPC|no space left/i.test(text))return'服务器空间不足，请清理空间后重试';
 if(/ENOENT|no such file/i.test(text))return'所需文件不存在，请查看诊断记录或更新修复程序';
 if(/ENOTFOUND|EAI_AGAIN|resolve.*host|DNS/i.test(text))return'域名解析失败，请检查域名和服务器网络';
 if(/timeout|timed out|ETIMEDOUT|AbortError/i.test(text))return'请求超时，请先查看当前进度，避免重复提交';
 if(/ECONNREFUSED|ECONNRESET|EPIPE|Failed to fetch|Load failed|NetworkError|network|connection/i.test(text))return'连接失败或已中断，请检查网络后查看当前进度';
 if(/EACCES|EPERM|permission|NotAllowedError|access denied/i.test(text))return'权限不足，操作未完成，请检查授权或查看诊断记录';
 if(/invalid.*token|authentication failed/i.test(text))return'身份验证失败，请检查登录信息或授权令牌';
 return'操作未完成，请查看诊断记录';
}
