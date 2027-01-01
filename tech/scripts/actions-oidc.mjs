import { matchesRepository } from '../src/github-identity.mjs';
import { SITE as site } from './delivery-client.mjs';
export async function oidcToken(){
 if (!matchesRepository(process.env) || process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('Newsletter repository identity or ref mismatch.');
 const auth=await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(site)}`,{headers:{Authorization:`Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`},signal:AbortSignal.timeout(15000)});
 if(!auth.ok)throw new Error('Actions OIDC unavailable.');
 const {value}=await auth.json();if(!value)throw new Error('Missing OIDC token.');
 console.log(`::add-mask::${value}`);return value;
}
