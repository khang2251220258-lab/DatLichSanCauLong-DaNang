const count = value => Number.isSafeInteger(value) && value >= 0;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const amount = value => typeof value === 'string' && /^\d+(\.\d+)?$/.test(value);
const fields = (value,keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const countKeys=['occurrences','recurring','one_time','cancelled','customers'];
const kinds=new Set(['status','date','hour','weekday','facility','court','area','account','facility_status','court_status','registration','registration_previous']);
const period = value => fields(value,[...countKeys,'booking_value','completed_value','cancellation_rate'])
  && countKeys.every(key=>count(value[key])) && value.one_time+value.recurring===value.occurrences
  && amount(value.booking_value) && amount(value.completed_value)
  && (value.cancellation_rate===null ? value.occurrences===0 : value.occurrences>0 && Number.isFinite(value.cancellation_rate) && value.cancellation_rate>=0 && value.cancellation_rate<=100);

export function analyticsInsightsResponse(value) {
  const metaKeys = Object.hasOwn(value?.meta ?? {}, 'graduation_demo_analytics') ? ['server_time','graduation_demo_analytics'] : ['server_time'];
  if (!fields(value,['data','meta']) || !fields(value.meta,metaKeys)
    || (metaKeys.length===2 && typeof value.meta.graduation_demo_analytics!=='boolean') || !Number.isFinite(Date.parse(value.meta.server_time))) return false;
  const data=value.data;
  return fields(data,['current','previous','previous_from','previous_to','returning_customers','groups'])
    && period(data.current) && period(data.previous) && date(data.previous_from) && date(data.previous_to) && count(data.returning_customers)
    && Array.isArray(data.groups) && data.groups.every(row=>fields(row,['kind','label','count']) && kinds.has(row.kind) && typeof row.label==='string' && count(row.count));
}
