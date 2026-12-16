// Windows libuv does not consistently expose Job Object ceilings. Mirror
// the same ceiling in this test process before importing the actual worker.
const mib=Number(process.env.LAB_MIB);
if(![512,768,960].includes(mib))throw Error('Invalid lab memory limit');
process.constrainedMemory=()=>mib*1048576;
