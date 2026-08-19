import React, { useEffect } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export default function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => onClose(), 3500);
    return () => clearTimeout(timer);
  }, [toast, onClose]);

  if (!toast) return null;

  const styles = {
    success: {
      bg: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
      icon: <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-400" />,
    },
    error: {
      bg: 'bg-red-500/10 border-red-500/30 text-red-300',
      icon: <AlertCircle className="w-5 h-5 shrink-0 text-red-400" />,
    },
    info: {
      bg: 'bg-blue-500/10 border-blue-500/30 text-blue-300',
      icon: <Info className="w-5 h-5 shrink-0 text-blue-400" />,
    },
  };

  const style = styles[toast.type] || styles.info;

  return (
    <div className="fixed top-20 right-4 z-[100] w-full max-w-sm animate-[fadeIn_0.2s_ease-out]">
      <div className={`flex items-start space-x-3 p-4 rounded-xl border backdrop-blur-md shadow-2xl ${style.bg}`}>
        {style.icon}
        <p className="text-sm font-medium flex-1">{toast.msg}</p>
        <button onClick={onClose} className="text-slate-400 hover:text-white shrink-0">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
