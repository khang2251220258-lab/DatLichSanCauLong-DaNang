import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const planner = fileURLToPath(new URL('./prepare-facility-integration.js', import.meta.url));
const source = JSON.parse(execFileSync(process.execPath,[planner],{encoding:'utf8'}));
const review = {
  version:1,
  classification:'SYNTHETIC_GRADUATION_DEMO',
  approvalState:'UNREVIEWED',
  sourceDataset:source.sourceDataset,
  facilities:source.facilities.map(item=>({
    externalKey:item.externalKey,name:item.name,address:item.address,sourceRowSha256:item.rowSha256,
    courtCount:item.courts.length,courts:item.courts,
    proposedOwnerExternalKey:null,ownerVerification:'MISSING',contact:null,contactVerification:item.contactConfiguration,
    demoHours:item.hours,demoHourlyPriceVnd:item.hourlyPriceVnd,
    verifiedHours:null,verifiedPricing:null,bookingTerms:null,termsConfiguration:'MISSING',
    assignedImages:[],imageReview:item.images,
    missing:item.warnings,bookingEligibility:'PREVIEW_ONLY',
    importEligible:false,productionPublicationEligible:false,
  })),
  imageCandidates:source.assets.map(item=>({filename:item.name,sha256:item.sha256,format:item.format,source:null,rights:item.rights})),
};
process.stdout.write(JSON.stringify(review,null,2)+'\n');
