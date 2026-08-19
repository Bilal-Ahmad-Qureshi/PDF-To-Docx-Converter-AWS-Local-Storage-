import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import * as pdfjsLib from 'pdfjs-dist';
import { fabric } from 'fabric';
import Navbar from '../components/Navbar';
import Toast from '../components/Toast';
import ConfirmDialog from '../components/ConfirmDialog';
import {
  Upload,
  PenTool,
  Minus,
  Square,
  Type,
  Eraser,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Save,
  Download,
  Send,
  File,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  LayoutGrid
} from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = `//cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.js`;

const API_BASE = 'http://localhost:5000/api';

export default function DashboardPage({ token, userEmail, onLogout, storageType, onToggleStorage }) {
  const [userFiles, setUserFiles] = useState([]);
  const [selectedUpload, setSelectedUpload] = useState(null);
  const [activeFile, setActiveFile] = useState(null);

  // PDF Viewer & Navigation
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [zoomScale, setZoomScale] = useState(1.0);
  const [thumbnails, setThumbnails] = useState([]);
  const [showThumbnails, setShowThumbnails] = useState(true);

  // Per-page JSON vector annotations store
  const [pageVectorStore, setPageVectorStore] = useState({});
  const currentPageRef = useRef(currentPage);
  const pageVectorStoreRef = useRef({});
  const zoomScaleRef = useRef(zoomScale);

  // Toolbar Configuration
  const [tool, setTool] = useState('select');
  const [drawColor, setDrawColor] = useState('#ef4444');
  const [lineWidth, setLineWidth] = useState(3);

  const pdfCanvasRef = useRef(null);
  const fabricCanvasContainerRef = useRef(null);
  const fabricCanvasRef = useRef(null);

  const [recipientEmail, setRecipientEmail] = useState('');

  // Toast notifications
  const [toast, setToast] = useState(null);
  const notify = (type, msg) => setToast({ type, msg });

  // Delete confirmation dialog state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const authConfig = { headers: { Authorization: `Bearer ${token}` } };

  // Keep references synchronized
  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    pageVectorStoreRef.current = pageVectorStore;
  }, [pageVectorStore]);

  useEffect(() => {
    zoomScaleRef.current = zoomScale;
  }, [zoomScale]);

  useEffect(() => {
    fetchUserFiles();
  }, []);

  useEffect(() => {
    if (activeFile) {
      loadPdfDocument(activeFile.url);
      const savedDraft = localStorage.getItem(`draft_${activeFile.id}`);
      if (savedDraft) {
        try {
          const parsed = JSON.parse(savedDraft);
          setPageVectorStore(parsed);
          pageVectorStoreRef.current = parsed;
        } catch (e) {
          setPageVectorStore({});
          pageVectorStoreRef.current = {};
        }
      } else {
        setPageVectorStore({});
        pageVectorStoreRef.current = {};
      }
    }
  }, [activeFile]);

  // Render page when PDF doc, page number, or zoom changes
  useEffect(() => {
    if (pdfDoc) {
      renderPage(currentPage);
    }
  }, [pdfDoc, currentPage, zoomScale]);

  // Initialize Fabric Canvas once
  useEffect(() => {
    if (!fabricCanvasContainerRef.current) return;

    const fabricCanvas = new fabric.Canvas('fabric-overlay', {
      isDrawingMode: false,
      selection: true,
    });
    fabricCanvasRef.current = fabricCanvas;

    const handleObjectChange = () => {
      autoSaveCurrentCanvas();
    };

    fabricCanvas.on('object:added', handleObjectChange);
    fabricCanvas.on('object:modified', handleObjectChange);
    fabricCanvas.on('object:removed', handleObjectChange);

    return () => {
      fabricCanvas.dispose();
      fabricCanvasRef.current = null;
    };
  }, [activeFile]);

  // Update drawing brush when tool or styles change
  useEffect(() => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;

    if (tool === 'pen') {
      fc.isDrawingMode = true;
      fc.freeDrawingBrush.color = drawColor;
      fc.freeDrawingBrush.width = lineWidth;
    } else {
      fc.isDrawingMode = false;
    }
  }, [tool, drawColor, lineWidth]);

  const autoSaveCurrentCanvas = () => {
    const fc = fabricCanvasRef.current;
    if (!fc || !activeFile) return;

    const currentPgIdx = currentPageRef.current - 1;
    const json = fc.toJSON();
    
    setPageVectorStore((prev) => {
      const updated = { ...prev, [currentPgIdx]: json };
      pageVectorStoreRef.current = updated;
      localStorage.setItem(`draft_${activeFile.id}`, JSON.stringify(updated));
      return updated;
    });
  };

  const fetchUserFiles = async () => {
    try {
      const res = await axios.get(`${API_BASE}/files`, authConfig);
      setUserFiles(res.data);
    } catch (err) {
      console.error('Failed to fetch user documents', err);
      notify('error', 'Could not load your documents.');
    }
  };

  const handleToggleStorage = async (type) => {
    await onToggleStorage(type);
    notify('info', `Storage engine switched to ${type.toUpperCase()}.`);
  };

  const handleUpload = async () => {
    if (!selectedUpload) return notify('error', 'Select a PDF file first.');
    const formData = new FormData();
    formData.append('pdf', selectedUpload);

    try {
      notify('info', 'Uploading document...');
      const res = await axios.post(`${API_BASE}/files/upload`, formData, authConfig);
      notify('success', 'Document uploaded successfully!');
      setActiveFile(res.data.file);
      setPageVectorStore({});
      pageVectorStoreRef.current = {};
      setSelectedUpload(null);
      fetchUserFiles();
    } catch (err) {
      notify('error', err.response?.data?.error || 'Upload failed.');
    }
  };

  const loadPdfDocument = async (url) => {
    try {
      const loadingTask = pdfjsLib.getDocument(url);
      const doc = await loadingTask.promise;
      setPdfDoc(doc);
      setNumPages(doc.numPages);
      setCurrentPage(1);

      generateThumbnails(doc);
    } catch (err) {
      notify('error', 'Failed to load PDF pages: ' + err.message);
    }
  };

  const generateThumbnails = async (doc) => {
    const thumbs = [];
    for (let i = 1; i <= Math.min(doc.numPages, 10); i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 0.2 });
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: ctx, viewport }).promise;
      thumbs.push(canvas.toDataURL());
    }
    setThumbnails(thumbs);
  };

  const handlePageSwitch = (targetPage) => {
    if (targetPage < 1 || targetPage > numPages || targetPage === currentPage) return;

    if (fabricCanvasRef.current) {
      const currentPgIdx = currentPage - 1;
      const json = fabricCanvasRef.current.toJSON();
      const updated = { ...pageVectorStoreRef.current, [currentPgIdx]: json };
      setPageVectorStore(updated);
      pageVectorStoreRef.current = updated;
      if (activeFile) {
        localStorage.setItem(`draft_${activeFile.id}`, JSON.stringify(updated));
      }
    }

    setCurrentPage(targetPage);
  };

  const renderPage = async (pageNumber) => {
    if (!pdfDoc) return;

    const page = await pdfDoc.getPage(pageNumber);
    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: zoomScale });

    const pdfCanvas = pdfCanvasRef.current;
    if (!pdfCanvas) return;
    const ctx = pdfCanvas.getContext('2d');

    pdfCanvas.width = Math.floor(viewport.width * dpr);
    pdfCanvas.height = Math.floor(viewport.height * dpr);
    pdfCanvas.style.width = `${viewport.width}px`;
    pdfCanvas.style.height = `${viewport.height}px`;

    ctx.scale(dpr, dpr);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const fc = fabricCanvasRef.current;
    if (fc) {
      fc.setWidth(viewport.width);
      fc.setHeight(viewport.height);
      fc.setZoom(zoomScale);
      fc.clear();

      const targetPageIdx = pageNumber - 1;
      const pageData = pageVectorStoreRef.current[targetPageIdx];
      
      if (pageData && pageData.objects && pageData.objects.length > 0) {
        fc.loadFromJSON(pageData, () => {
          fc.renderAll();
        });
      }
    }
  };

  const addLine = () => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;
    const scale = zoomScaleRef.current || 1.0;
    const line = new fabric.Line([50 / scale, 50 / scale, 200 / scale, 50 / scale], {
      stroke: drawColor,
      strokeWidth: lineWidth,
      selectable: true,
    });
    fc.add(line);
    fc.setActiveObject(line);
    setTool('select');
  };

  const addRectangle = () => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;
    const scale = zoomScaleRef.current || 1.0;
    const rect = new fabric.Rect({
      left: 100 / scale,
      top: 100 / scale,
      fill: 'transparent',
      stroke: drawColor,
      strokeWidth: lineWidth,
      width: 150 / scale,
      height: 100 / scale,
    });
    fc.add(rect);
    fc.setActiveObject(rect);
    setTool('select');
  };

  const addText = () => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;
    const scale = zoomScaleRef.current || 1.0;
    const text = new fabric.IText('Double click to edit', {
      left: 100 / scale,
      top: 100 / scale,
      fill: drawColor,
      fontSize: Math.max(16, lineWidth * 6) / scale,
    });
    fc.add(text);
    fc.setActiveObject(text);
    setTool('select');
  };

  const deleteSelectedObject = () => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;
    const activeObjects = fc.getActiveObjects();
    if (activeObjects.length === 0) {
      notify('info', 'Select a drawing or shape first to remove it.');
      return;
    }
    activeObjects.forEach((obj) => fc.remove(obj));
    fc.discardActiveObject();
    fc.renderAll();
    autoSaveCurrentCanvas();
    notify('success', 'Removed selected annotation.');
  };

  const clearCurrentPageCanvas = () => {
    const fc = fabricCanvasRef.current;
    if (!fc) return;
    fc.clear();
    autoSaveCurrentCanvas();
    notify('success', `Cleared all annotations on page ${currentPage}.`);
  };

  const handleSaveAnnotatedPDF = async () => {
    if (!fabricCanvasRef.current || !activeFile || !pdfDoc) return;

    // 1. Commit current active page state
    const currentPgIdx = currentPage - 1;
    const currentJson = fabricCanvasRef.current.toJSON();
    const updatedStore = { ...pageVectorStoreRef.current, [currentPgIdx]: currentJson };
    setPageVectorStore(updatedStore);
    pageVectorStoreRef.current = updatedStore;

    // 2. Generate crisp unscaled base page overlays (Scale 1.0)
    const overlaysPNG = {};

    for (const [pageIdxStr, json] of Object.entries(updatedStore)) {
      const pNum = parseInt(pageIdxStr, 10) + 1;
      if (pNum <= numPages && json && json.objects && json.objects.length > 0) {
        const page = await pdfDoc.getPage(pNum);
        const unscaledViewport = page.getViewport({ scale: 1.0 });

        const tempCanvas = new fabric.StaticCanvas(null, {
          width: unscaledViewport.width,
          height: unscaledViewport.height,
        });

        tempCanvas.setZoom(1.0);

        await new Promise((resolve) => {
          tempCanvas.loadFromJSON(json, () => {
            tempCanvas.renderAll();
            overlaysPNG[pageIdxStr] = tempCanvas.toDataURL({ format: 'png' });
            resolve();
          });
        });
      }
    }

    try {
      notify('info', 'Flattening vector layers & uploading to outputs/...');
      const res = await axios.post(
        `${API_BASE}/files/save-annotated`,
        { originalFileName: activeFile.fileName, overlays: overlaysPNG },
        authConfig
      );

      notify('success', `Saved directly to ${res.data.file.storageType.toUpperCase()} outputs/!`);
      setActiveFile(res.data.file);
      localStorage.removeItem(`draft_${activeFile.id}`);
      fetchUserFiles();
    } catch (err) {
      notify('error', 'Failed to save edits: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleSendEmail = async () => {
    if (!recipientEmail) return notify('error', 'Enter a recipient email first.');
    try {
      notify('info', 'Sending email...');
      await axios.post(
        `${API_BASE}/files/send-email`,
        { recipientEmail, fileName: activeFile.fileName },
        authConfig
      );
      notify('success', `Email sent to ${recipientEmail}!`);
      setRecipientEmail('');
    } catch (err) {
      notify('error', 'Email failed: ' + (err.response?.data?.error || err.message));
    }
  };

  const requestDeleteFile = (file) => {
    setDeleteTarget(file);
  };

  const cancelDeleteFile = () => {
    setDeleteTarget(null);
  };

  const confirmDeleteFile = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await axios.delete(`${API_BASE}/files/${deleteTarget.id}`, authConfig);
      notify('success', `"${deleteTarget.originalName}" was deleted.`);

      localStorage.removeItem(`draft_${deleteTarget.id}`);

      if (activeFile?.id === deleteTarget.id) {
        setActiveFile(null);
        setPdfDoc(null);
        setNumPages(0);
        setThumbnails([]);
        setPageVectorStore({});
        pageVectorStoreRef.current = {};
      }

      fetchUserFiles();
    } catch (err) {
      notify('error', 'Could not delete file: ' + (err.response?.data?.error || err.message));
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-950">
      <Navbar
        userEmail={userEmail}
        onLogout={onLogout}
        storageType={storageType}
        onToggleStorage={handleToggleStorage}
      />

      <Toast toast={toast} onClose={() => setToast(null)} />

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete this document?"
        message={
          deleteTarget
            ? `"${deleteTarget.originalName}" will be permanently removed from ${deleteTarget.storageType.toUpperCase()} storage. This cannot be undone.`
            : ''
        }
        onConfirm={confirmDeleteFile}
        onCancel={cancelDeleteFile}
      />

      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* Left Side: Upload & Library */}
        <div className="lg:col-span-4 space-y-6">

          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 backdrop-blur-md">
            <h2 className="text-base font-semibold text-white mb-4 flex items-center space-x-2">
              <Upload className="w-5 h-5 text-blue-500" />
              <span>Upload PDF Document</span>
            </h2>
            <div className="space-y-4">
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => setSelectedUpload(e.target.files[0])}
                className="w-full text-xs text-slate-400 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700 cursor-pointer"
              />
              <button
                onClick={handleUpload}
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-xl transition-all shadow-lg shadow-blue-600/20 flex items-center justify-center space-x-2"
              >
                <span>Upload PDF</span>
              </button>
            </div>
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 backdrop-blur-md">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-white flex items-center space-x-2">
                <File className="w-5 h-5 text-blue-500" />
                <span>Your Library</span>
              </h2>
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-400">
                {userFiles.length} {userFiles.length === 1 ? 'file' : 'files'}
              </span>
            </div>

            {userFiles.length === 0 ? (
              <p className="text-xs text-slate-500 italic">No files uploaded yet.</p>
            ) : (
              <div className="space-y-2 max-h-[350px] overflow-y-auto pr-1">
                {userFiles.map((file) => {
                  const isOutput = file.fileName?.startsWith('outputs/');
                  return (
                    <div
                      key={file.id}
                      className={`p-3 rounded-xl border transition-all flex items-center justify-between ${
                        activeFile?.id === file.id
                          ? 'bg-blue-600/10 border-blue-500/40 text-blue-300'
                          : 'bg-slate-950/40 border-slate-800/80 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <div className="truncate mr-2 flex-1">
                        <p className="text-xs font-semibold text-slate-200 truncate">{file.originalName}</p>
                        <div className="flex items-center space-x-2 mt-1">
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                              isOutput
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                : 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                            }`}
                          >
                            {isOutput ? '📁 outputs' : '📁 inputs'}
                          </span>
                          <span className="text-[10px] text-slate-500 uppercase font-mono">{file.storageType}</span>
                        </div>
                      </div>
                      <div className="flex items-center space-x-1 shrink-0">
                        <button
                          onClick={() => setActiveFile(file)}
                          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium transition-colors"
                        >
                          Edit
                        </button>
                        <a href={file.url} target="_blank" rel="noreferrer" className="p-1.5 text-slate-400 hover:text-white">
                          <Download className="w-4 h-4" />
                        </a>
                        <button
                          onClick={() => requestDeleteFile(file)}
                          className="p-1.5 text-slate-400 hover:text-red-400"
                          title="Delete file"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Side: PDF Editor */}
        <div className="lg:col-span-8 space-y-6">
          {activeFile ? (
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 backdrop-blur-md space-y-6">

              {/* Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                <div className="flex items-center space-x-1">
                  <button
                    onClick={() => setTool('select')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      tool === 'select' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Select
                  </button>
                  <button
                    onClick={() => setTool('pen')}
                    className={`p-2 rounded-lg text-xs font-medium flex items-center space-x-1 ${
                      tool === 'pen' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <PenTool className="w-4 h-4" />
                  </button>
                  <button onClick={addLine} className="p-2 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg">
                    <Minus className="w-4 h-4" />
                  </button>
                  <button onClick={addRectangle} className="p-2 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg">
                    <Square className="w-4 h-4" />
                  </button>
                  <button onClick={addText} className="p-2 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg">
                    <Type className="w-4 h-4" />
                  </button>
                  <button onClick={deleteSelectedObject} className="p-2 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-lg">
                    <Eraser className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center space-x-3">
                  <div className="flex items-center space-x-1 border-r border-slate-800 pr-3">
                    <button 
                      onClick={() => setZoomScale((z) => Math.max(0.4, Number((z - 0.1).toFixed(1))))} 
                      className="p-1.5 text-slate-400 hover:text-white"
                      title="Zoom Out (10%)"
                    >
                      <ZoomOut className="w-4 h-4" />
                    </button>
                    <span className="text-xs text-slate-300 font-mono font-bold w-12 text-center">
                      {Math.round(zoomScale * 100)}%
                    </span>
                    <button 
                      onClick={() => setZoomScale((z) => Math.min(2.5, Number((z + 0.1).toFixed(1))))} 
                      className="p-1.5 text-slate-400 hover:text-white"
                      title="Zoom In (10%)"
                    >
                      <ZoomIn className="w-4 h-4" />
                    </button>
                    <button 
                      onClick={() => setZoomScale(1.0)} 
                      className="p-1.5 text-slate-400 hover:text-white"
                      title="Reset Zoom (100%)"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <input
                    type="color"
                    value={drawColor}
                    onChange={(e) => setDrawColor(e.target.value)}
                    className="w-7 h-7 bg-transparent border-0 cursor-pointer rounded-md"
                  />
                  <input
                    type="range"
                    min="1"
                    max="10"
                    value={lineWidth}
                    onChange={(e) => setLineWidth(Number(e.target.value))}
                    className="w-16 accent-blue-500 cursor-pointer"
                  />
                  <button onClick={clearCurrentPageCanvas} className="p-2 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-lg" title="Clear page annotations">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Navigation Header */}
              <div className="flex items-center justify-between text-xs text-slate-400">
                <button
                  onClick={() => setShowThumbnails(!showThumbnails)}
                  className="flex items-center space-x-1 px-3 py-1.5 bg-slate-800/80 hover:bg-slate-700 rounded-lg text-slate-200"
                >
                  <LayoutGrid className="w-4 h-4" />
                  <span>Thumbnails</span>
                </button>
                <div className="flex items-center space-x-3">
                  <button
                    disabled={currentPage <= 1}
                    onClick={() => handlePageSwitch(currentPage - 1)}
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg text-slate-200"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span>
                    Page <strong className="text-white">{currentPage}</strong> of <strong className="text-white">{numPages}</strong>
                  </span>
                  <button
                    disabled={currentPage >= numPages}
                    onClick={() => handlePageSwitch(currentPage + 1)}
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg text-slate-200"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Viewer Container with Landscape & Overflow Handling */}
              <div className="flex space-x-4 bg-slate-950/60 p-4 rounded-xl border border-slate-800/80 min-h-[550px] max-h-[75vh] overflow-hidden">
                {showThumbnails && thumbnails.length > 0 && (
                  <div className="w-28 shrink-0 space-y-2 overflow-y-auto pr-2 border-r border-slate-800">
                    {thumbnails.map((src, idx) => (
                      <button
                        key={idx}
                        onClick={() => handlePageSwitch(idx + 1)}
                        className={`w-full p-1 rounded-lg border transition-all ${
                          currentPage === idx + 1 ? 'border-blue-500 bg-blue-500/10' : 'border-slate-800 opacity-60 hover:opacity-100'
                        }`}
                      >
                        <img src={src} alt={`Page ${idx + 1}`} className="w-full rounded" />
                        <span className="text-[10px] text-slate-400 mt-1 block">p. {idx + 1}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex-1 flex items-start justify-center overflow-auto p-2">
                  <div className="relative inline-block shadow-2xl rounded-lg overflow-visible">
                    <canvas ref={pdfCanvasRef} className="block" />
                    <div ref={fabricCanvasContainerRef} className="absolute top-0 left-0">
                      <canvas id="fabric-overlay" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-800">
                <button
                  onClick={handleSaveAnnotatedPDF}
                  className="py-2.5 px-5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl text-xs transition-all shadow-lg shadow-emerald-600/20 flex items-center space-x-2"
                >
                  <Save className="w-4 h-4" />
                  <span>Save Vector Annotations to {storageType.toUpperCase()}</span>
                </button>

                <div className="flex items-center space-x-2 w-full sm:w-auto">
                  <input
                    type="email"
                    placeholder="Recipient email address"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500 flex-1 sm:w-56"
                  />
                  <button
                    onClick={handleSendEmail}
                    className="py-2 px-4 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-xl text-xs transition-all flex items-center space-x-1 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Email PDF</span>
                  </button>
                </div>
              </div>

            </div>
          ) : (
            <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl p-12 text-center text-slate-500">
              <File className="w-12 h-12 mx-auto mb-3 opacity-30 text-blue-500" />
              <p className="text-sm font-medium text-slate-400">No Document Selected</p>
              <p className="text-xs mt-1">Select or upload a PDF document to begin editing.</p>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}