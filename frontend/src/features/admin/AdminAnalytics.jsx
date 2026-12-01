import { useState } from 'react';
import { AdminLayout, AdminPageHeader } from './AdminShared';
import { AnalyticsInsights, AnalyticsRangeForm } from '../owner/AnalyticsInsights';
import { defaultAnalyticsRange } from '../owner/OwnerAnalytics';

export function AdminAnalytics() {
  const [range,setRange]=useState(()=>defaultAnalyticsRange());
  return <AdminLayout><AdminPageHeader title="Thống kê hệ thống" />
    <AnalyticsRangeForm range={range} onApply={setRange}/>
    <AnalyticsInsights admin path={'/admin/analytics/overview?'+new URLSearchParams(range)}/>
  </AdminLayout>;
}