import { requireRemoteApproval } from './approval.mjs';
requireRemoteApproval('check-parent.mjs');
// Read-only parent verification. Print public metadata only; never read secret files.
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dirname,resolve} from 'node:path';
import {cloudflare} from './cloudflare.mjs';
import {redactCommandOutput} from './command-output.mjs';
try {
  const source=JSON.parse(readFileSync('../step-17-testing-and-observability/resource-targets.json','utf8'));
  const target=JSON.parse(readFileSync('resource-targets.json','utf8'));
  if(source.neonProjectId!==target.neonProjectId||source.neonBranchId!==target.neonParentBranchId)throw new Error('Parent configuration mismatch.');
  const npm=resolve(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  const child=spawnSync(process.execPath,[npm,'exec','--yes','--cache',resolve('.wrangler/npm-cache'),'--package=neon@9.15.5','--','neon','branches','get',
    source.neonBranchId,'--project-id',source.neonProjectId,'--output','json'],{encoding:'utf8',timeout:120000,stdio:['ignore','pipe','pipe']});
  if(child.status!==0)throw new Error(redactCommandOutput([child.stdout,child.stderr,child.error?.message].filter(Boolean).join('\n')));
  const value=JSON.parse(child.stdout);
  const objects=[];
  function visit(item){if(item&&typeof item==='object'){objects.push(item);for(const child of Object.values(item))visit(child);}}
  visit(value);
  const branch=objects.find(item=>item.id===source.neonBranchId&&typeof item.name==='string');
  if(!branch)throw new Error('Neon response did not identify the expected branch.');
  if(branch.project_id&&branch.project_id!==source.neonProjectId)throw new Error('Neon project mismatch.');
  console.log(JSON.stringify({projectName:source.neonProjectName,projectId:source.neonProjectId,
    parentBranchName:branch.name,parentBranchId:branch.id,state:branch.current_state??null},null,2));
  for(const [tier,id,database] of [['shared',source.hyperdriveSharedId,'neondb'],['enterprise',source.hyperdriveEnterpriseId,'stockroom_enterprise']]) {
    const raw=cloudflare(['hyperdrive','get',id]);
    const hd=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));
    const publicOrigin={tier,host:hd.origin?.host,database:hd.origin?.database,user:hd.origin?.user,cachingDisabled:hd.caching?.disabled};
    if(publicOrigin.host!==source.neonHost||publicOrigin.database!==database||publicOrigin.user!=='learn_mcp_step_17_connector')throw new Error('Live Step 17 Hyperdrive origin does not match its recorded finished target.');
    console.log(JSON.stringify(publicOrigin));
  }
  console.log('PASS: live parent metadata and Step 17 Hyperdrive origins match the recorded finished Step 17 database target. No resource changed.');
}catch(error){console.error(redactCommandOutput(error instanceof Error?error.message:error));process.exitCode=1;}
