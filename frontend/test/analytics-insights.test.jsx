import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AnalyticsInsights, AnalyticsRangeForm } from '../src/features/owner/AnalyticsInsights';
import { analyticsInsightsResponse } from '../src/features/owner/analyticsInsightsResponse';
const mocks=vi.hoisted(()=>({read:vi.fn()}));
vi.mock('../src/features/admin/useReliableAdminRead',()=>({useReliableAdminRead:(...args)=>mocks.read(...args)}));
const period={occurrences:0,one_time:0,recurring:0,cancelled:0,customers:0,booking_value:'0',completed_value:'0',cancellation_rate:null};
const fixture={data:{current:period,previous:period,previous_from:'2026-11-20',previous_to:'2026-11-23',
  returning_customers:0,groups:[{kind:'status',label:'REJECTED',count:0}]},meta:{server_time:'2026-11-25T00:00:00.000Z'}};

it('switches chart scope, renders loading and error, and displays authoritative empty results',()=>{
  const retry=vi.fn().mockResolvedValue(undefined);
  mocks.read.mockReturnValueOnce({loading:true}).mockReturnValueOnce({error:new Error(),refresh:retry}).mockReturnValue({value:fixture});
  const {rerender}=render(<AnalyticsInsights path="/owner/analytics/insights?court_id=1"/>);
  expect(screen.getByRole('status')).toBeTruthy();
  rerender(<AnalyticsInsights path="/owner/analytics/insights?court_id=2"/>);
  fireEvent.click(screen.getByRole('button',{name:'Thử lại'}));
  expect(retry).toHaveBeenCalledOnce();
  rerender(<AnalyticsInsights path="/admin/analytics/overview" admin/>);
  expect(screen.getByText('Đã từ chối',{exact:true})).toBeTruthy();
  expect(mocks.read).toHaveBeenLastCalledWith('/admin/analytics/overview',analyticsInsightsResponse);
  expect(analyticsInsightsResponse(fixture)).toBe(true);
  expect(analyticsInsightsResponse({...fixture,data:{...fixture.data,returning_customers:-1}})).toBe(false);
});
it('rejects reversed date ranges before reloading reports',()=>{
  const apply=vi.fn();
  render(<AnalyticsRangeForm range={{from:'2026-11-24',to:'2026-11-27'}} onApply={apply}/>);
  fireEvent.change(screen.getByLabelText('Đến ngày'),{target:{value:'2026-11-22'}});
  fireEvent.click(screen.getByRole('button',{name:'Áp dụng'}));
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Đến ngày'),{target:{value:'2026-11-26'}});
  fireEvent.click(screen.getByRole('button',{name:'Áp dụng'}));
  expect(apply).toHaveBeenCalledWith({from:'2026-11-24',to:'2026-11-26'});
});
it.each([true, false])('renders the effective disclosure and preserves metrics for admin=%s', admin => {
  const mode = value => ({value:{...fixture,meta:{...fixture.meta,graduation_demo_analytics:value}}});
  mocks.read.mockReturnValue(mode(true));
  const {rerender}=render(<AnalyticsInsights path="/analytics/overview" admin={admin}/>);
  const disclosure=admin?'Thống kê có bao gồm dữ liệu mô phỏng.':'Bao gồm dữ liệu mô phỏng';
  const note=screen.getByText(disclosure);
  expect(note.closest('.ai-disclosure')!==null).toBe(admin);
  expect(screen.queryByText(/loại trừ các cơ sở mô phỏng/)).toBeNull();
  const kpis=document.querySelector('.ai-kpis').textContent;
  mocks.read.mockReturnValue(mode(false));
  rerender(<AnalyticsInsights path="/analytics/overview" admin={admin}/>);
  expect(screen.queryByText(/loại trừ các cơ sở mô phỏng/)).toBeTruthy();
  expect(document.querySelector('.ai-kpis').textContent).toBe(kpis);
  mocks.read.mockReturnValue({value:fixture});
  rerender(<AnalyticsInsights path="/analytics/overview" admin={admin}/>);
  expect(screen.queryByText(disclosure)).toBeNull();
  expect(screen.queryByText(/loại trừ các cơ sở mô phỏng/)).toBeNull();
  expect(analyticsInsightsResponse(mode(true).value)).toBe(true);
  expect(analyticsInsightsResponse(mode(false).value)).toBe(true);
  expect(analyticsInsightsResponse(mode('true').value)).toBe(false);
});

it('keeps Owner status colors tied to identifiers and preserves the Admin palette', () => {
  const colors = {
    CANCELLED:'148, 163, 184', COMPLETED:'37, 99, 235', CONFIRMED:'22, 163, 74',
    PENDING_CONFIRMATION:'234, 179, 8', PENDING_PAYMENT:'234, 179, 8', REJECTED:'220, 38, 38',
  };
  const load = statuses => mocks.read.mockReturnValue({value:{...fixture,data:{...fixture.data,
    groups:statuses.map(label=>({kind:'status',label,count:1}))}}});
  const swatches = () => [...document.querySelectorAll('.ai-group-status .ai-swatch')].map(node=>node.style.background);
  const ring = () => document.querySelector('.ai-group-status .ai-ring').style.background;
  const statuses = Object.keys(colors);
  load(statuses.toReversed());
  const {rerender}=render(<AnalyticsInsights path="/owner/analytics/insights"/>);
  expect(swatches()).toEqual(statuses.map(key=>'rgb('+colors[key]+')'));
  for (const value of swatches()) expect(ring()).toContain(value);
  load(['REJECTED','CONFIRMED']);
  rerender(<AnalyticsInsights path="/owner/analytics/insights"/>);
  expect(swatches()).toEqual(['rgb(22, 163, 74)','rgb(220, 38, 38)']);
  expect(ring()).toContain('rgb(22, 163, 74)');
  expect(ring()).toContain('rgb(220, 38, 38)');
  rerender(<AnalyticsInsights path="/admin/analytics/overview" admin/>);
  expect(swatches()).toEqual(['rgb(4, 120, 87)','rgb(37, 99, 163)']);
  expect(ring()).toContain('rgb(4, 120, 87)');
  expect(ring()).toContain('rgb(37, 99, 163)');
});
