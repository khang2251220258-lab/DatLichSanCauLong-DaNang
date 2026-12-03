import { lazy, Suspense } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router';
import { CustomerWorkspace, GuestOnly, RequireAuth } from '../features/auth/guards';
import { BookingDraftProvider } from '../features/bookings/draft';
import { AuthLayout } from '../features/auth/AuthUI';
import { HYBRID_DEMO_CATALOG, hybridDemoCatalogEnabled } from '../config/publicCatalog';
import { publicCatalogOnly as configuredPublicCatalogOnly } from '../config/runtimeMode';

const route = (loader, name) => lazy(() => loader().then(module => ({ default: module[name] })));
const buildHybridDemoCatalog = import.meta.env.VITE_PUBLIC_CATALOG_MODE === HYBRID_DEMO_CATALOG
  || (!import.meta.env.PROD && !import.meta.env.VITE_PUBLIC_CATALOG_MODE);
const Home = lazy(() => import('../App'));
const FacilityList = route(() => import('../features/facilities/FacilityList'), 'FacilityList');
const FacilityDetail = route(() => import('../features/facilities/FacilityDetail'), 'FacilityDetail');
const DemoCatalogList = buildHybridDemoCatalog ? route(() => import('../features/facilities/DemoCatalog'), 'DemoCatalogList') : null;
const DemoCatalogDetail = buildHybridDemoCatalog ? route(() => import('../features/facilities/DemoCatalog'), 'DemoCatalogDetail') : null;
const BookingConfirm = route(() => import('../features/bookings/BookingConfirmEntry'), 'BookingConfirm');
const BookingList = route(() => import('../features/bookings/BookingList'), 'BookingList');
const BookingDetail = route(() => import('../features/bookings/BookingDetail'), 'BookingDetail');
const PaymentPage = route(() => import('../features/payments/PaymentPage'), 'PaymentPage');
const OwnerBookingList = route(() => import('../features/owner/OwnerPages'), 'OwnerBookingList');
const OwnerDashboard = route(() => import('../features/owner/OwnerDashboard'), 'OwnerDashboard');
const OwnerBookingDetail = route(() => import('../features/owner/OwnerPages'), 'OwnerBookingDetail');
const OwnerFacilityList = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerFacilityList');
const OwnerFacilityCreate = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerFacilityCreate');
const OwnerFacilityDetail = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerFacilityDetail');
const OwnerFacilityEdit = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerFacilityEdit');
const OwnerCourtList = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerCourtList');
const OwnerCourtCreate = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerCourtCreate');
const OwnerCourtEdit = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerCourtEdit');
const OwnerPricing = route(() => import('../features/owner/OwnerFacilityPages'), 'OwnerPricing');
const OwnerFacilityTerms = route(() => import('../features/owner/OwnerFacilityTerms'), 'OwnerFacilityTerms');
const OwnerFacilityContact = route(() => import('../features/owner/OwnerFacilityContact'), 'OwnerFacilityContact');
const OwnerFacilityPresentation = route(() => import('../features/owner/OwnerFacilityPresentation'), 'OwnerFacilityPresentation');
const OwnerCancellationPolicy = route(() => import('../features/owner/OwnerCancellationPolicy'), 'OwnerCancellationPolicy');
const OwnerAnalytics = route(() => import('../features/owner/OwnerAnalytics'), 'OwnerAnalytics');
const NotificationCenter = route(() => import('../features/notifications/NotificationCenter'), 'NotificationCenter');
const AdminFacilityList = route(() => import('../features/admin/AdminFacilityPages'), 'AdminFacilityList');
const AdminAnalytics = route(() => import('../features/admin/AdminAnalytics'), 'AdminAnalytics');
const AdminDashboard = route(() => import('../features/admin/AdminDashboard'), 'AdminDashboard');
const AdminFacilityDetail = route(() => import('../features/admin/AdminFacilityPages'), 'AdminFacilityDetail');
const CustomerOwnerRequest = route(() => import('../features/ownerRequests/OwnerRequestPages'), 'CustomerOwnerRequest');
const AdminOwnerRequestList = route(() => import('../features/ownerRequests/OwnerRequestPages'), 'AdminOwnerRequestList');
const AdminOwnerRequestDetail = route(() => import('../features/ownerRequests/OwnerRequestPages'), 'AdminOwnerRequestDetail');
const AdminAmenityCatalog = route(() => import('../features/admin/AdminAmenityCatalog'), 'AdminAmenityCatalog');
const AdminBookingList = route(() => import('../features/admin/AdminBookingRedesign'), 'AdminBookingList');
const AdminBookingDetail = route(() => import('../features/admin/AdminBookingRedesign'), 'AdminBookingDetail');
const AdminUserList = route(() => import('../features/admin/AdminUserRedesign'), 'AdminUserListPage');
const AdminUserDetail = route(() => import('../features/admin/AdminUserRedesign'), 'AdminUserDetail');
const LoginPage = route(() => import('../features/auth/AuthPages'), 'LoginPage');
const LoginGateway = route(() => import('../features/auth/AuthPages'), 'LoginGateway');
const RegisterPage = route(() => import('../features/auth/AuthPages'), 'RegisterPage');
const ForgotPage = route(() => import('../features/auth/AuthPages'), 'ForgotPage');
const ResetPage = route(() => import('../features/auth/AuthPages'), 'ResetPage');
const ProfilePage = route(() => import('../features/profile/ProfilePage'), 'ProfilePage');
const RecurringConfirm = route(() => import('../features/recurring/RecurringPages'), 'RecurringConfirm');
const CustomerSeriesList = route(() => import('../features/recurring/RecurringPages'), 'CustomerSeriesList');
const CustomerSeriesDetail = route(() => import('../features/recurring/RecurringPages'), 'CustomerSeriesDetail');
const OwnerSeriesList = route(() => import('../features/recurring/RecurringPages'), 'OwnerSeriesList');
const OwnerSeriesDetail = route(() => import('../features/recurring/RecurringPages'), 'OwnerSeriesDetail');

export function RouteLoading() {
  return <main className="route-loading" aria-busy="true"><p role="status">Đang mở trang…</p></main>;
}

export function AppRoutes({ tokenVault, catalogModeEnabled = hybridDemoCatalogEnabled, publicCatalogOnly = configuredPublicCatalogOnly }) {
  return <BookingDraftProvider><Suspense fallback={<RouteLoading/>}><Routes>
    <Route element={<CustomerWorkspace publicBrowsing />}>
    <Route path="/" element={<Home />} />
    <Route path="/facilities" element={<FacilityList bookingEnabled={!publicCatalogOnly} catalogModeEnabled={catalogModeEnabled} />} />
    <Route path="/facilities/:facility_id" element={<FacilityDetail bookingEnabled={!publicCatalogOnly} />} />
    {catalogModeEnabled && DemoCatalogList && <Route path="/demo-catalog" element={<DemoCatalogList />} />}
    {catalogModeEnabled && DemoCatalogDetail && <Route path="/demo-catalog/:demo_id" element={<DemoCatalogDetail />} />}
    </Route>
    {publicCatalogOnly && <Route path="*" element={<AuthLayout redesign="recovery" title="Không tìm thấy trang"><Link to="/facilities">Về danh sách sân</Link></AuthLayout>} />}
    {!publicCatalogOnly && <>
    <Route element={<CustomerWorkspace />}>
    <Route path="/facilities/:facility_id/booking-confirm" element={<RequireAuth capability="CUSTOMER"><BookingConfirm /></RequireAuth>} />
    <Route path="/facilities/:facility_id/recurring-confirm" element={<RequireAuth capability="CUSTOMER"><RecurringConfirm /></RequireAuth>} />
    <Route path="/bookings" element={<RequireAuth capability="CUSTOMER"><BookingList /></RequireAuth>} />
    <Route path="/booking-series" element={<RequireAuth capability="CUSTOMER"><CustomerSeriesList /></RequireAuth>} />
    <Route path="/booking-series/:series_id" element={<RequireAuth capability="CUSTOMER"><CustomerSeriesDetail /></RequireAuth>} />
    <Route path="/bookings/:id" element={<RequireAuth capability="CUSTOMER"><BookingDetail /></RequireAuth>} />
    <Route path="/bookings/:id/payment" element={<RequireAuth capability="CUSTOMER"><PaymentPage /></RequireAuth>} />
    </Route>
    <Route path="/owner/bookings" element={<RequireAuth capability="OWNER"><OwnerBookingList /></RequireAuth>} />
    <Route path="/owner" element={<RequireAuth capability="OWNER"><OwnerDashboard /></RequireAuth>} />
    <Route path="/owner/bookings/:booking_id" element={<RequireAuth capability="OWNER"><OwnerBookingDetail /></RequireAuth>} />
    <Route path="/owner/booking-series" element={<RequireAuth capability="OWNER"><OwnerSeriesList /></RequireAuth>} />
    <Route path="/owner/booking-series/:series_id" element={<RequireAuth capability="OWNER"><OwnerSeriesDetail /></RequireAuth>} />
    <Route path="/owner/facilities" element={<RequireAuth capability="OWNER"><OwnerFacilityList /></RequireAuth>} />
    <Route path="/owner/facilities/new" element={<RequireAuth capability="OWNER">{import.meta.env.VITE_EXCLUSIVE_ROLES === '1' ? <Navigate to="/owner/facilities" replace /> : <OwnerFacilityCreate />}</RequireAuth>} />
    <Route path="/owner/facilities/:facility_id" element={<RequireAuth capability="OWNER"><OwnerFacilityDetail /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/edit" element={<RequireAuth capability="OWNER"><OwnerFacilityEdit /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/courts" element={<RequireAuth capability="OWNER"><OwnerCourtList /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/courts/new" element={<RequireAuth capability="OWNER"><OwnerCourtCreate /></RequireAuth>} />
    <Route path="/owner/courts/:court_id/edit" element={<RequireAuth capability="OWNER"><OwnerCourtEdit /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/pricing" element={<RequireAuth capability="OWNER"><OwnerPricing /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/terms" element={<RequireAuth capability="OWNER"><OwnerFacilityTerms /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/contact" element={<RequireAuth capability="OWNER"><OwnerFacilityContact /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/images-amenities" element={<RequireAuth capability="OWNER"><OwnerFacilityPresentation /></RequireAuth>} />
    <Route path="/owner/facilities/:facility_id/cancellation-policy" element={<RequireAuth capability="OWNER"><OwnerCancellationPolicy /></RequireAuth>} />
    <Route path="/owner/analytics" element={<RequireAuth capability="OWNER"><OwnerAnalytics /></RequireAuth>} />
    <Route path="/admin/facilities" element={<RequireAuth capability="ADMIN"><AdminFacilityList /></RequireAuth>} />
    <Route path="/admin/analytics" element={<RequireAuth capability="ADMIN"><AdminAnalytics /></RequireAuth>} />
    <Route path="/admin" element={<RequireAuth capability="ADMIN"><AdminDashboard /></RequireAuth>} />
    <Route path="/admin/facilities/:facility_id" element={<RequireAuth capability="ADMIN"><AdminFacilityDetail /></RequireAuth>} />
    {import.meta.env.VITE_EXCLUSIVE_ROLES !== '1' && <>
      <Route path="/owner-request" element={<RequireAuth capability="CUSTOMER"><CustomerOwnerRequest /></RequireAuth>} />
      <Route path="/admin/owner-requests" element={<RequireAuth capability="ADMIN"><AdminOwnerRequestList /></RequireAuth>} />
      <Route path="/admin/owner-requests/:request_id" element={<RequireAuth capability="ADMIN"><AdminOwnerRequestDetail /></RequireAuth>} />
    </>}
    <Route path="/admin/amenities" element={<RequireAuth capability="ADMIN"><AdminAmenityCatalog /></RequireAuth>} />
    <Route path="/admin/bookings" element={<RequireAuth capability="ADMIN"><AdminBookingList /></RequireAuth>} />
    <Route path="/admin/bookings/:booking_id" element={<RequireAuth capability="ADMIN"><AdminBookingDetail /></RequireAuth>} />
    <Route path="/admin/users" element={<RequireAuth capability="ADMIN"><AdminUserList /></RequireAuth>} />
    <Route path="/admin/users/:id" element={<RequireAuth capability="ADMIN"><AdminUserDetail /></RequireAuth>} />
    <Route path="/login" element={<GuestOnly>{import.meta.env.VITE_EXCLUSIVE_ROLES === '1'
      ? <LoginGateway />
      : <LoginPage />}</GuestOnly>} />
    <Route path="/customer/login" element={<GuestOnly><LoginPage portal="customer" /></GuestOnly>} />
    <Route path="/owner/login" element={<GuestOnly><LoginPage portal="owner" /></GuestOnly>} />
    <Route path="/admin/login" element={<GuestOnly><LoginPage portal="admin" /></GuestOnly>} />
    <Route path="/register" element={<GuestOnly><RegisterPage /></GuestOnly>} />
    <Route path="/forgot-password" element={<GuestOnly><ForgotPage /></GuestOnly>} />
    <Route path="/reset-password" element={<ResetPage tokenVault={tokenVault} />} />
    <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
    <Route path="/notifications" element={<RequireAuth><NotificationCenter /></RequireAuth>} />
    <Route path="*" element={<AuthLayout redesign="recovery" title="Không tìm thấy trang"><Link to="/login">Về đăng nhập</Link></AuthLayout>} />
    </>}
  </Routes></Suspense></BookingDraftProvider>;
}
