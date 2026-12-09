import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { loginSchema } from '../validations/schemas';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import Modal from '../components/Modal';
import saltProductionImg from '../assets/salt-production.jpg';
import sbmLogo from '../assets/logo.png';

export default function LoginPage() {
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetUser, setResetUser] = useState('');
  const [resetReason, setResetReason] = useState('');

  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (values) => {
    setSubmitting(true);
    setErrorMsg('');
    try {
      await login(values.username, values.password);
      toast.success('Signed in to SBM Saltpan ERP');
      navigate('/dashboard');
    } catch (err) {
      setErrorMsg(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetRequest = async (e) => {
    e.preventDefault();
    try {
      const res = await axiosClient.post('/auth/request-password-reset', {
        usernameOrEmail: resetUser,
        reason: resetReason,
      });
      toast.success(res.data.message);
      setResetOpen(false);
      setResetUser('');
      setResetReason('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div className="login-page">

      {/* ── Full-screen background image ── */}
      <div className="login-bg">
        <img src={saltProductionImg} alt="" aria-hidden="true" />
        <div className="login-bg-overlay" />
      </div>

      {/* ── Bottom branding strip ── */}
      <div className="login-brand-strip">
        <h2>SBM GROUP — SALTPAN ERP</h2>
        <p>Integrated Coastal Saltpan Operations · Pan-wise Field Monitoring · Production Lifecycle · Audits & Analytics</p>
      </div>

      {/* ── Floating login card ── */}
      <div className="login-card">

        {/* Logo */}
        <div className="login-card-logo">
          <img src={sbmLogo} alt="SBM Group of Companies" className="login-logo" />
        </div>

        {/* Title */}
        <div className="login-card-header">
          <h1>SBM SALTPAN ERP</h1>
          <p>Sign in with your authorized credentials</p>
        </div>

        {/* Error */}
        {errorMsg && (
          <div className="alert-banner danger" style={{ marginBottom: 16 }}>
            {errorMsg}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="form-group mb-3">
            <label className="form-label" htmlFor="username">Username or Email</label>
            <input
              id="username"
              className="form-control"
              placeholder="e.g. md_admin"
              autoComplete="username"
              {...register('username')}
            />
            {errors.username && <span className="form-error">{errors.username.message}</span>}
          </div>

          <div className="form-group mb-5">
            <label className="form-label" htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              className="form-control"
              placeholder="Enter your password"
              autoComplete="current-password"
              {...register('password')}
            />
            {errors.password && <span className="form-error">{errors.password.message}</span>}
          </div>

          <button
            type="submit"
            className="btn btn-login"
            disabled={submitting}
          >
            <Lock size={15} />
            {submitting ? 'Authenticating…' : 'Sign In'}
          </button>
        </form>

        {/* Footer */}
        <div className="login-card-footer">
          <button
            type="button"
            className="login-forgot-btn"
            onClick={() => setResetOpen(true)}
          >
            Forgot Password?
          </button>
          <span className="login-secure-tag">
            <ShieldCheck size={12} /> SQL Server 2022
          </span>
        </div>
      </div>

      {/* ── Reset password modal ── */}
      <Modal
        isOpen={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Request Password Reset"
        narrow
      >
        <form onSubmit={handleResetRequest}>
          <div className="form-group mb-3">
            <label className="form-label">Username or Email</label>
            <input
              className="form-control"
              required
              value={resetUser}
              onChange={(e) => setResetUser(e.target.value)}
            />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Reason (optional)</label>
            <input
              className="form-control"
              value={resetReason}
              onChange={(e) => setResetReason(e.target.value)}
            />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setResetOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Notify Admin</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
