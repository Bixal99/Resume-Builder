// =============================================================================
// Live Preview Renderer & Page Budgeting Engine
// =============================================================================

const PreviewManager = (() => {
    let iframe = null;
    let zoomSelect = null;
    let updatePreview = null;
    let targetPages = 1;

    function buildPreviewSheets(source, { width, height }) {
        const sheets = source.ownerDocument.createElement('div');
        sheets.className = 'preview-sheets';
        source.replaceWith(sheets);

        function addSheet() {
            const sheet = source.cloneNode(false);
            sheet.style.setProperty('width', `${width}px`, 'important');
            sheet.style.setProperty('min-height', `${height}px`, 'important');
            sheet.setAttribute('aria-label', `Page ${sheets.childElementCount + 1}`);
            sheets.append(sheet);
            return sheet;
        }

        function sectionItems(section) {
            const content = section.querySelector(':scope > .section-content');
            if (content?.childElementCount === 1 && content.firstElementChild.matches('.skills-grid, ul, ol')) {
                return content.firstElementChild;
            }
            return content;
        }

        let sheet = addSheet();
        for (const block of source.children) {
            let fragment = block.cloneNode(true);
            sheet.append(fragment);
            if (sheet.offsetHeight <= height + 1) continue;

            let group = sectionItems(fragment);
            if (!group || group.childElementCount < 2) {
                if (sheet.childElementCount > 1) {
                    sheet = addSheet();
                    sheet.append(fragment);
                }
                continue;
            }

            // Keep a section heading with its first entry and move whole entries between sheets.
            const items = [...group.children];
            group.replaceChildren();
            const sectionShell = fragment.cloneNode(true);
            for (const item of items) {
                group.append(item);
                if (sheet.offsetHeight <= height + 1) continue;

                const hasPreviousItems = group.childElementCount > 1;
                if (!hasPreviousItems && sheet.childElementCount === 1) continue;

                if (!hasPreviousItems) fragment.remove();
                sheet = addSheet();
                fragment = sectionShell.cloneNode(true);
                if (hasPreviousItems) fragment.querySelector(':scope > .section-title')?.remove();
                group = sectionItems(fragment);
                group.append(item);
                sheet.append(fragment);
            }
        }

        if (sheets.childElementCount === 1) addSheet();
        return sheets;
    }

    function init() {
        iframe = document.getElementById('preview-iframe');
        zoomSelect = document.getElementById('preview-zoom');
        if (!iframe) return;

        // Target Page Toggle (1P vs 2P)
        const btnTarget1 = document.getElementById('target-1-page');
        const btnTarget2 = document.getElementById('target-2-page');
        let sourcePage = null;
        let sheets = null;
        let contentHeight = null;
        let isLiveExtractionActive = false;

        function syncPageTarget() {
            const savedTarget = ResumeStore.get('target_pages') || ResumeStore.get('theme_settings')?.target_pages;
            targetPages = Number(savedTarget) === 2 ? 2 : 1;
            btnTarget1?.classList.toggle('active', targetPages === 1);
            btnTarget2?.classList.toggle('active', targetPages === 2);
            btnTarget1?.setAttribute('aria-pressed', String(targetPages === 1));
            btnTarget2?.setAttribute('aria-pressed', String(targetPages === 2));
        }

        function paperSize() {
            const size = sourcePage?.dataset.pageSize || ResumeStore.get('page_size');
            return size === 'Letter' ? { width: 816, height: 1056 } : { width: 794, height: 1123 };
        }

        function updatePageLayout() {
            if (!sourcePage) return;

            const doc = sourcePage.ownerDocument;
            if (sheets) {
                sheets.replaceWith(sourcePage);
                sheets = null;
            }
            doc.body.classList.remove('preview-paginated');
            applyZoom();
            contentHeight = sourcePage.scrollHeight;
            if (targetPages === 2 && !isLiveExtractionActive) {
                doc.body.classList.add('preview-paginated');
                sheets = buildPreviewSheets(sourcePage, paperSize());
                applyZoom();
            }
            checkPageFullness();
        }

        if (btnTarget1 && btnTarget2) {
            syncPageTarget();
            function selectPageTarget(pages) {
                ResumeStore.set({
                    target_pages: pages,
                    theme_settings: { ...ResumeStore.get('theme_settings'), target_pages: pages },
                });
                ResumeStore.save();
            }
            btnTarget1.addEventListener('click', () => selectPageTarget(1));
            btnTarget2.addEventListener('click', () => selectPageTarget(2));
        }

        // Auto-Fit Content Button (Eliminates Page Budgeting Anxiety)
        const btnAutoFit = document.getElementById('btn-autofit-content');
        if (btnAutoFit) {
            btnAutoFit.addEventListener('click', autoFitContent);
        }

        function checkPageFullness() {
            if (!iframe) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;

                const pageEl = doc.querySelector('.resume-page') || doc.body;
                if (!pageEl) return;

                const { height: pageHeight } = paperSize();
                const actualHeight = sheets ? contentHeight : pageEl.scrollHeight;
                const totalTargetHeight = targetPages * pageHeight;
                const fullnessPct = Math.round((actualHeight / totalTargetHeight) * 100);

                const indicator = document.getElementById('preview-page-indicator');
                if (!indicator) return;

                indicator.style.display = 'inline-flex';

                if ((sheets?.childElementCount || 1) > targetPages) {
                    indicator.className = 'page-fullness-badge overflow';
                    indicator.textContent = `${sheets.childElementCount} pages in preview`;
                    indicator.title = 'Click Auto-Fit Content to compress spacing.';
                } else if (actualHeight <= totalTargetHeight) {
                    indicator.className = 'page-fullness-badge optimal';
                    indicator.textContent = `${targetPages}P Budget: ${fullnessPct}% (Optimal)`;
                    indicator.title = `Your resume fits perfectly within the ${targetPages}-page budget.`;
                } else {
                    const overflowLines = Math.max(1, Math.round((actualHeight - totalTargetHeight) / 22));
                    indicator.className = 'page-fullness-badge overflow';
                    indicator.textContent = `⚠️ Spilling ~${overflowLines} line${overflowLines > 1 ? 's' : ''} (${fullnessPct}%)`;
                    indicator.title = `Resume is overflowing ${targetPages} page(s). Click "Auto-Fit Content" to automatically compress spacing.`;
                }
            } catch (e) {
                console.warn('Fullness check error:', e);
            }
        }

        function autoFitContent() {
            const doc = iframe?.contentDocument || iframe?.contentWindow?.document;
            const pageEl = doc?.querySelector('.resume-page') || doc?.body;
            const { height: pageHeight } = paperSize();
            const actualHeight = sheets ? contentHeight : (pageEl?.scrollHeight || pageHeight);
            const totalTargetHeight = targetPages * pageHeight;

            const currentTheme = ResumeStore.get('theme_settings') || {};

            if (actualHeight > totalTargetHeight || (sheets?.childElementCount || 1) > targetPages) {
                // Determine how aggressively to compress
                const overflowPct = (actualHeight - totalTargetHeight) / totalTargetHeight;

                let newTheme = { ...currentTheme, target_pages: targetPages };

                if (overflowPct > 0.25) {
                    // Heavy overflow: use tiny font size and compact margins/spacing
                    newTheme.section_spacing = 'compact';
                    newTheme.line_spacing = 'tight';
                    newTheme.font_size = 'tiny';
                    newTheme.page_margin = 'compact';
                } else if (overflowPct > 0.08) {
                    // Moderate overflow: use compact margins, tight spacing, compact font scale
                    newTheme.section_spacing = 'compact';
                    newTheme.line_spacing = 'tight';
                    newTheme.font_size = 'compact';
                    newTheme.page_margin = 'compact';
                } else {
                    // Slight overflow (1-4 lines): compact spacing and tight line height
                    newTheme.section_spacing = 'compact';
                    newTheme.line_spacing = 'tight';
                    newTheme.font_size = 'normal';
                }

                ResumeStore.set('target_pages', targetPages);
                ResumeStore.set('theme_settings', newTheme);
                ResumeStore.save();

                if (typeof showToast === 'function') {
                    showToast(`⚡ Auto-Fit applied! Balanced spacing & font scale to lock into ${targetPages} page(s).`, 'success');
                }
            } else if (actualHeight < totalTargetHeight * 0.75 && targetPages === 1) {
                // Plenty of room: can relax spacing
                const newTheme = {
                    ...currentTheme,
                    section_spacing: 'normal',
                    line_spacing: 'normal',
                    font_size: 'normal',
                    page_margin: 'normal'
                };
                ResumeStore.set('theme_settings', newTheme);
                ResumeStore.save();

                if (typeof showToast === 'function') {
                    showToast('Resume fits comfortably with standard spacing!', 'info');
                }
            } else {
                if (typeof showToast === 'function') {
                    showToast(`Resume already fits optimal within ${targetPages} page budget (${Math.round(actualHeight/totalTargetHeight*100)}%)!`, 'success');
                }
            }

            refresh();
        }

        let pendingHighlight = null;

        function applyHighlightToDoc(doc, fieldOrSection) {
            if (!doc || !fieldOrSection) return;
            
            // Ensure highlight CSS is present in iframe head
            if (!doc.getElementById('resumate-highlight-styles')) {
                const style = doc.createElement('style');
                style.id = 'resumate-highlight-styles';
                style.textContent = `
                    @keyframes templateFieldHighlight {
                        0% {
                            background-color: rgba(99, 102, 241, 0.32) !important;
                            outline: 2.5px solid #6366f1 !important;
                            box-shadow: 0 0 14px rgba(99, 102, 241, 0.4) !important;
                            border-radius: 4px;
                        }
                        50% {
                            background-color: rgba(16, 185, 129, 0.25) !important;
                            outline: 2.5px solid #10b981 !important;
                            box-shadow: 0 0 16px rgba(16, 185, 129, 0.45) !important;
                            border-radius: 4px;
                        }
                        100% {
                            background-color: transparent !important;
                            outline: 2.5px solid transparent !important;
                            box-shadow: none !important;
                        }
                    }
                    .template-field-highlight {
                        animation: templateFieldHighlight 2.4s cubic-bezier(0.16, 1, 0.3, 1) forwards !important;
                        position: relative;
                    }
                `;
                (doc.head || doc.body).appendChild(style);
            }

            let selector = '';
            switch (fieldOrSection) {
                case 'first_name':
                case 'last_name':
                    selector = '.resume-name, .header-content h1, .header-name';
                    break;
                case 'professional_title':
                    selector = '.resume-title, .header-content p, .header-title';
                    break;
                case 'email':
                    selector = 'a[href^="mailto:"], .contact-info, .header-contact';
                    break;
                case 'phone':
                case 'address':
                case 'location':
                case 'linkedin':
                case 'github':
                case 'portfolio':
                case 'website':
                    selector = '.contact-info, .header-contact';
                    break;
                case 'summary':
                    selector = '[data-section-type="summary"], .summary-text, .summary-section';
                    break;
                case 'experience':
                    selector = '[data-section-type="experience"], .experience-section';
                    break;
                case 'education':
                    selector = '[data-section-type="education"], .education-section';
                    break;
                case 'projects':
                    selector = '[data-section-type="projects"], .projects-section';
                    break;
                case 'skills':
                    selector = '[data-section-type="skills"], .skills-section';
                    break;
                case 'certifications':
                    selector = '[data-section-type="certifications"]';
                    break;
                case 'languages':
                    selector = '[data-section-type="languages"]';
                    break;
                default:
                    selector = `[data-section-type="${fieldOrSection}"]`;
            }

            const el = doc.querySelector(selector);
            if (el) {
                el.classList.remove('template-field-highlight');
                void el.offsetWidth;
                el.classList.add('template-field-highlight');
                try {
                    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
                    if (doc.documentElement) doc.documentElement.scrollLeft = 0;
                    if (doc.body) doc.body.scrollLeft = 0;
                } catch (e) {}
                setTimeout(() => {
                    if (el) el.classList.remove('template-field-highlight');
                }, 2500);
            }
        }

        function highlightField(fieldOrSection) {
            pendingHighlight = fieldOrSection;
            if (!iframe) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (doc) {
                    applyHighlightToDoc(doc, fieldOrSection);
                }
            } catch (e) {
                console.warn('Highlight field error:', e);
            }
        }

        function setLiveExtractionActive(active) {
            isLiveExtractionActive = !!active;
            if (isLiveExtractionActive && sheets) updatePageLayout();
        }

        let previewRequest = 0;
        async function forceUpdatePreview() {
            const request = ++previewRequest;
            try {
                const data = ResumeStore.getResumeData();
                const html = await API.getPreview(data);
                if (request !== previewRequest || isLiveExtractionActive) return;
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                doc.open();
                doc.write(html);
                doc.close();
                sourcePage = doc.querySelector('.resume-page');
                sheets = null;

                try {
                    if (doc.documentElement) doc.documentElement.scrollLeft = 0;
                    if (doc.body) doc.body.scrollLeft = 0;
                } catch (e) {}

                attachExternalLinkDelegation(doc);

                updatePageLayout();
                const fitAfterFontsLoad = async () => {
                    await doc.fonts?.ready;
                    if (request === previewRequest && !isLiveExtractionActive) updatePageLayout();
                };
                if (doc.readyState === 'complete') {
                    fitAfterFontsLoad();
                } else {
                    iframe.addEventListener('load', fitAfterFontsLoad, { once: true });
                }

                // Re-apply any pending highlight to newly rendered template
                if (pendingHighlight) {
                    const currentHighlight = pendingHighlight;
                    setTimeout(() => {
                        const newDoc = iframe.contentDocument || iframe.contentWindow.document;
                        if (newDoc) {
                            applyHighlightToDoc(newDoc, currentHighlight);
                        }
                    }, 50);
                }
            } catch (e) {
                console.warn('Preview update failed:', e);
            }
        }

        updatePreview = debounce(async () => {
            if (isLiveExtractionActive) {
                return;
            }
            await forceUpdatePreview();
        }, 350);

        // Subscribe to store changes
        ResumeStore.subscribe(() => {
            const previousTarget = targetPages;
            syncPageTarget();
            if (previousTarget !== targetPages) updatePageLayout();
            updatePreview();
        });

        // Zoom control
        function applyZoom() {
            if (!zoomSelect || !iframe) return;
            const wrapper = document.getElementById('preview-iframe-wrapper');
            const { width, height } = paperSize();
            const previewHeight = sheets?.offsetHeight || height;
            let scale = 1;
            
            if (zoomSelect.value === 'auto') {
                const container = document.getElementById('preview-container');
                const cw = container.clientWidth;
                scale = Math.min(1.2, Math.max(0.3, (cw - 40) / width));
            } else {
                scale = parseFloat(zoomSelect.value);
            }
            
            iframe.style.width = `${width}px`;
            iframe.style.height = `${previewHeight}px`;
            iframe.style.transform = `scale(${scale})`;
            if (wrapper) {
                wrapper.style.width = `${width * scale}px`;
                wrapper.style.height = `${previewHeight * scale}px`;
            }
        }

        if (zoomSelect) {
            zoomSelect.addEventListener('change', applyZoom);
            window.addEventListener('resize', debounce(applyZoom, 100));
        }

        // Initial preview
        updatePreview();
        setTimeout(applyZoom, 50);

        // Expose highlightField on PreviewManager object
        PreviewManager.highlightField = highlightField;
        PreviewManager.prepareForLiveExtraction = prepareForLiveExtraction;
        PreviewManager.updateFieldDirectly = updateFieldDirectly;
        PreviewManager.updateSectionDirectly = updateSectionDirectly;

        function injectHighlightStyles(doc) {
            if (!doc) return;
            if (!doc.getElementById('resumate-highlight-styles')) {
                const style = doc.createElement('style');
                style.id = 'resumate-highlight-styles';
                style.textContent = `
                    @keyframes templateFieldHighlight {
                        0% {
                            background-color: rgba(99, 102, 241, 0.35) !important;
                            outline: 2.5px solid #6366f1 !important;
                            box-shadow: 0 0 16px rgba(99, 102, 241, 0.45) !important;
                            border-radius: 4px;
                        }
                        50% {
                            background-color: rgba(16, 185, 129, 0.28) !important;
                            outline: 2.5px solid #10b981 !important;
                            box-shadow: 0 0 18px rgba(16, 185, 129, 0.5) !important;
                            border-radius: 4px;
                        }
                        100% {
                            background-color: transparent !important;
                            outline: 2.5px solid transparent !important;
                            box-shadow: none !important;
                        }
                    }
                    .template-field-highlight {
                        animation: templateFieldHighlight 2.4s cubic-bezier(0.16, 1, 0.3, 1) forwards !important;
                        position: relative;
                    }
                    @keyframes liveShimmer {
                        0% { background-position: -200% 0; }
                        100% { background-position: 200% 0; }
                    }
                    .live-slot-placeholder {
                        background: linear-gradient(90deg, rgba(99, 102, 241, 0.05) 0%, rgba(99, 102, 241, 0.16) 50%, rgba(99, 102, 241, 0.05) 100%);
                        background-size: 200% 100%;
                        animation: liveShimmer 2s infinite linear;
                        border: 1.5px dashed rgba(99, 102, 241, 0.38);
                        border-radius: 6px;
                        padding: 8px 14px;
                        margin-bottom: 12px;
                        color: #6366f1;
                        font-size: 0.85rem;
                        font-weight: 500;
                        display: flex;
                        align-items: center;
                        gap: 8px;
                        transition: all 0.35s ease;
                    }
                    .live-slot-placeholder.slot-name {
                        height: 38px;
                        font-size: 1.2rem;
                        font-weight: 700;
                    }
                    .live-slot-placeholder.slot-title {
                        height: 26px;
                        font-size: 0.95rem;
                        width: 60%;
                    }
                    .live-slot-placeholder.slot-contact {
                        height: 24px;
                        font-size: 0.8rem;
                        width: 85%;
                    }
                    .live-slot-placeholder.slot-section {
                        min-height: 48px;
                    }
                `;
                (doc.head || doc.body).appendChild(style);
            }
        }

        function escapeDocHtml(str) {
            if (!str) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        }

        function formatBulletsToHtml(text) {
            if (!text) return '';
            const lines = String(text).split('\n').map(l => l.trim()).filter(Boolean);
            const hasBullets = lines.some(l => l.startsWith('-') || l.startsWith('•') || l.startsWith('*'));
            if (hasBullets) {
                const items = lines.map(l => `<li>${escapeDocHtml(l.replace(/^[-•*]\s*/, ''))}</li>`).join('');
                return `<ul class="entry-list">${items}</ul>`;
            }
            return lines.map(l => `<p>${escapeDocHtml(l)}</p>`).join('');
        }

        function renderDocExperienceEntry(exp) {
            const position = exp.position || exp.title;
            const title = escapeDocHtml(position || exp.company || '');
            const employer = position && exp.company ? `<span class="experience-employer">${escapeDocHtml(exp.company)}</span>` : '';
            const details = [employer, escapeDocHtml(exp.location)].filter(Boolean).join(' · ');
            const dateRange = [exp.start_date, exp.is_current ? 'Present' : exp.end_date].filter(Boolean).join(' – ');
            const description = exp.description ? `<div class="entry-description">${formatBulletsToHtml(exp.description)}</div>` : '';
            const highlights = Array.isArray(exp.achievements) ? exp.achievements.filter(Boolean) : [];
            const bullets = highlights.length ? `<ul class="entry-list">${highlights.map(item => `<li>${escapeDocHtml(item)}</li>`).join('')}</ul>` : '';
            
            return `
                <div class="entry">
                    <div class="entry-header">
                        <div class="entry-left">
                            <h3 class="entry-title">${title}</h3>
                            ${details ? `<p class="entry-subtitle">${details}</p>` : ''}
                        </div>
                        ${dateRange ? `<div class="entry-right"><span class="entry-date">${escapeDocHtml(dateRange)}</span></div>` : ''}
                    </div>
                    ${description}
                    ${bullets}
                </div>
            `;
        }

        function renderDocEducationEntry(edu) {
            let d = (edu.degree || '').trim();
            let f = (edu.field_of_study || '').trim();
            if (d && (!f || !f.trim())) {
                const mIn = d.match(/^(.*?)\s+in\s+(.+)$/i);
                if (mIn) {
                    d = mIn[1].trim().replace(/[,.;]+$/, '');
                    f = mIn[2].trim().replace(/[,.;]+$/, '');
                } else {
                    const mDash = d.match(/^(.*?)\s+[-–—]\s+(.+)$/);
                    if (mDash) {
                        d = mDash[1].trim().replace(/[,.;]+$/, '');
                        f = mDash[2].trim().replace(/[,.;]+$/, '');
                    }
                }
            }
            const degree = escapeDocHtml(d);
            const field = f ? ` in ${escapeDocHtml(f)}` : '';
            const inst = escapeDocHtml(edu.institution || '');
            const loc = edu.location ? ` · ${escapeDocHtml(edu.location)}` : '';
            const dateRange = `${edu.start_date || ''}${edu.start_date ? ' – ' : ''}${edu.is_current ? 'Present' : (edu.end_date || '')}`;
            const grade = edu.grade ? `<span class="entry-badge">${escapeDocHtml(edu.grade)}</span>` : '';
            
            return `
                <div class="entry">
                    <div class="entry-header">
                        <div class="entry-left">
                            <h3 class="entry-title">${degree}${field}</h3>
                            <p class="entry-subtitle">${inst}${loc}</p>
                        </div>
                        <div class="entry-right">
                            <span class="entry-date">${dateRange}</span>
                            ${grade}
                        </div>
                    </div>
                    ${edu.description ? `<div class="entry-description">${formatBulletsToHtml(edu.description)}</div>` : ''}
                </div>
            `;
        }

        const DUMMY_LINK_WORDS = new Set(['linkedin', 'github', 'portfolio', 'website', 'live', 'demo', 'link', 'url', 'site', 'none', 'null', 'n/a', 'na']);

        function formatExternalUrl(url) {
            if (!url) return '';
            let u = String(url).trim();
            if (DUMMY_LINK_WORDS.has(u.toLowerCase())) return '';
            if (u.startsWith('mailto:') || u.startsWith('tel:')) return u;
            if (!u.includes('.') && !u.includes('/')) return '';
            if (u.startsWith('http://') || u.startsWith('https://')) {
                return u;
            }
            return 'https://' + u;
        }

        function attachExternalLinkDelegation(targetDoc) {
            if (!targetDoc) return;
            const win = targetDoc.defaultView || window;
            if (targetDoc._linkClickHandler) {
                targetDoc.removeEventListener('click', targetDoc._linkClickHandler, true);
            }
            targetDoc._linkClickHandler = function(e) {
                const a = e.target.closest('a');
                if (!a) return;
                const href = a.getAttribute('href');
                if (!href || href === '#' || href.startsWith('javascript:')) return;
                
                if (href.startsWith('mailto:') || href.startsWith('tel:')) {
                    win.location.href = href;
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                
                e.preventDefault();
                e.stopPropagation();
                let safeUrl = href.trim();
                if (!safeUrl.startsWith('http://') && !safeUrl.startsWith('https://')) {
                    safeUrl = 'https://' + safeUrl;
                }
                window.open(safeUrl, '_blank', 'noopener,noreferrer');
            };
            targetDoc.addEventListener('click', targetDoc._linkClickHandler, true);
        }

        function normalizePreviewSkillCategory(cat) {
            if (!cat) return 'Technical Skills';
            let c = String(cat).trim().replace(/[:]+$/, '').toLowerCase();
            c = c.replace(/&amp;/g, '&').replace(/\s+/g, ' ');
            if (c.includes('framework') || c.includes('framwork') || c.includes('librar')) {
                return 'Frameworks & Libraries';
            }
            if (c.includes('tool') || c.includes('platform') || c.includes('devops')) {
                return 'Tools & Platforms';
            }
            if (c.includes('soft') || c.includes('interpersonal') || c.includes('management')) {
                return 'Soft Skills';
            }
            if (c.includes('tech') || c.includes('language') || c.includes('coding') || c.includes('program') || c.includes('competenc')) {
                return 'Technical Skills';
            }
            return String(cat).trim().replace(/[:]+$/, '');
        }

        function formatSkillCategoryTitle(cat) {
            const raw = escapeDocHtml(cat).replace(/[:]+$/, '');
            if (raw.toLowerCase() === 'frameworks &amp; libraries' || raw.toLowerCase() === 'frameworks & libraries') {
                return 'Frameworks &amp;<br>Libraries:';
            }
            if (raw.toLowerCase() === 'tools &amp; platforms' || raw.toLowerCase() === 'tools & platforms' || raw.toLowerCase() === 'tools') {
                return 'Tools &amp;<br>Platforms:';
            }
            return `${raw}:`;
        }

        function renderDocSkillsHtml(skills) {
            if (!Array.isArray(skills) || skills.length === 0) return '';
            const categories = {};
            const seenSkills = new Set();
            skills.forEach(s => {
                const name = typeof s === 'string' ? s : (s.name || '');
                if (!name || !name.trim()) return;
                const trimmedName = name.trim();
                const lowerName = trimmedName.toLowerCase();
                if (seenSkills.has(lowerName)) return;
                seenSkills.add(lowerName);

                const rawCat = (typeof s === 'object' && s.category) ? s.category : 'Technical Skills';
                const cat = normalizePreviewSkillCategory(rawCat);

                if (!categories[cat]) categories[cat] = [];
                categories[cat].push(trimmedName);
            });
            
            return `
                <div class="skills-grid">
                    ${Object.entries(categories).map(([cat, names]) => `
                        <div class="skill-category" data-category-slug="${cat.toLowerCase().replace(/[^a-z0-9]/g, '')}">
                            <h4 class="skill-category-title">${formatSkillCategoryTitle(cat)}</h4>
                            <div class="skill-tags">
                                ${names.map(n => `<span class="tag">${escapeDocHtml(n)}</span>`).join('')}
                            </div>
                        </div>
                    `).join('')}
                </div>
            `;
        }

        function renderDocProjectEntry(proj) {
            const title = escapeDocHtml(proj.title || '');
            const ghUrl = formatExternalUrl(proj.github_url);
            const gh = ghUrl ? `<a href="${escapeDocHtml(ghUrl)}" class="entry-link" target="_blank" rel="noopener noreferrer">GitHub</a>` : '';
            const liveUrl = formatExternalUrl(proj.live_url);
            const live = liveUrl ? `<a href="${escapeDocHtml(liveUrl)}" class="entry-link" target="_blank" rel="noopener noreferrer">Live</a>` : '';
            const dateSpan = proj.date ? `<div class="entry-right"><span class="entry-date">${escapeDocHtml(proj.date)}</span></div>` : '';
            const descHtml = proj.description ? `<div class="entry-description">${formatBulletsToHtml(proj.description)}</div>` : '';
            const techTags = Array.isArray(proj.technologies) && proj.technologies.length > 0
                ? `<div class="tech-tags">${proj.technologies.map(t => `<span class="tag">${escapeDocHtml(t)}</span>`).join('')}</div>`
                : '';
            const highlights = Array.isArray(proj.highlights) && proj.highlights.length > 0
                ? `<ul class="entry-list">${proj.highlights.map(h => `<li>${escapeDocHtml(h)}</li>`).join('')}</ul>`
                : '';
            
            return `
                <div class="entry">
                    <div class="entry-header">
                        <div class="entry-left">
                            <h3 class="entry-title">${title} ${gh} ${live}</h3>
                        </div>
                        ${dateSpan}
                    </div>
                    ${descHtml}
                    ${techTags}
                    ${highlights}
                </div>
            `;
        }

        function renderDocCertificationEntry(cert) {
            const cObj = typeof cert === 'string' ? { name: cert } : (cert || {});
            const name = escapeDocHtml(cObj.name || cObj.title || '');
            const credUrl = formatExternalUrl(cObj.credential_url || cObj.url);
            const cred = credUrl ? `<a href="${escapeDocHtml(credUrl)}" class="entry-link" target="_blank" rel="noopener noreferrer">View credential</a>` : '';
            const issuer = cObj.issuer ? `<p class="entry-subtitle">${escapeDocHtml(cObj.issuer)}</p>` : '';
            const date = cObj.date ? `<span class="entry-date">${escapeDocHtml(cObj.date)}</span>` : '';
            return `
                <div class="entry entry-compact">
                    <div class="entry-header">
                        <div class="entry-left"><div class="credential-heading"><h3 class="entry-title">${name}</h3>${cred}</div>${issuer}</div>
                        ${date ? `<div class="entry-right">${date}</div>` : ''}
                    </div>
                </div>
            `;
        }

        function renderDocLanguagesHtml(languages) {
            if (!Array.isArray(languages)) return '';
            return `
                <div class="languages-list" style="display: flex; flex-wrap: wrap; gap: 8px;">
                    ${languages.map(l => {
                        const lObj = typeof l === 'string' ? { name: l } : (l || {});
                        return `<span class="tag">${escapeDocHtml(lObj.name || '')}${lObj.fluency ? ` (${escapeDocHtml(lObj.fluency)})` : ''}</span>`;
                    }).join('')}
                </div>
            `;
        }

        function triggerElHighlight(el) {
            if (!el) return;
            el.classList.remove('template-field-highlight');
            void el.offsetWidth;
            el.classList.add('template-field-highlight');
            try {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            } catch (e) {}
            setTimeout(() => {
                if (el) el.classList.remove('template-field-highlight');
            }, 2500);
        }

        function prepareForLiveExtraction() {
            if (!iframe) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;
                injectHighlightStyles(doc);

                let page = doc.querySelector('.resume-page');
                if (!page) {
                    page = doc.createElement('div');
                    page.className = 'resume-page';
                    page.setAttribute('data-page-size', 'A4');
                    doc.body.innerHTML = '';
                    doc.body.appendChild(page);
                }

                let header = page.querySelector('.resume-header');
                if (!header) {
                    header = doc.createElement('header');
                    header.className = 'resume-header';
                    page.insertBefore(header, page.firstChild);
                }

                let headerContent = header.querySelector('.header-content');
                if (!headerContent) {
                    headerContent = doc.createElement('div');
                    headerContent.className = 'header-content';
                    header.appendChild(headerContent);
                }

                // If no name currently, show clean placeholder slots
                if (!headerContent.querySelector('.resume-name')) {
                    headerContent.innerHTML = `
                        <div class="live-slot-placeholder slot-name" data-slot="name">
                            <span class="slot-shimmer">⚡ Extracting Name...</span>
                        </div>
                        <div class="live-slot-placeholder slot-title" data-slot="title">
                            <span class="slot-shimmer">⚡ Extracting Professional Title...</span>
                        </div>
                        <div class="live-slot-placeholder slot-contact" data-slot="contact">
                            <span class="slot-shimmer">⚡ Extracting Contact & Links...</span>
                        </div>
                    `;
                }

                // Placeholder for Summary
                if (!page.querySelector('[data-section-type="summary"]')) {
                    const sumSlot = doc.createElement('div');
                    sumSlot.className = 'live-slot-placeholder slot-section';
                    sumSlot.setAttribute('data-slot', 'summary');
                    sumSlot.innerHTML = `<span class="slot-shimmer">⚡ Extracting Professional Summary...</span>`;
                    page.appendChild(sumSlot);
                }

                // Placeholder for Education
                if (!page.querySelector('[data-section-type="education"]')) {
                    const eduSlot = doc.createElement('div');
                    eduSlot.className = 'live-slot-placeholder slot-section';
                    eduSlot.setAttribute('data-slot', 'education');
                    eduSlot.innerHTML = `<span class="slot-shimmer">⚡ Extracting Education...</span>`;
                    page.appendChild(eduSlot);
                }

                // Placeholder for Projects
                if (!page.querySelector('[data-section-type="projects"]')) {
                    const projSlot = doc.createElement('div');
                    projSlot.className = 'live-slot-placeholder slot-section';
                    projSlot.setAttribute('data-slot', 'projects');
                    projSlot.innerHTML = `<span class="slot-shimmer">⚡ Extracting Projects & Technologies...</span>`;
                    page.appendChild(projSlot);
                }

                // Placeholder for Skills
                if (!page.querySelector('[data-section-type="skills"]')) {
                    const sklSlot = doc.createElement('div');
                    sklSlot.className = 'live-slot-placeholder slot-section';
                    sklSlot.setAttribute('data-slot', 'skills');
                    sklSlot.innerHTML = `<span class="slot-shimmer">⚡ Extracting Technical Skills...</span>`;
                    page.appendChild(sklSlot);
                }
            } catch (e) {
                console.warn('prepareForLiveExtraction error:', e);
            }
        }

        function updateFieldDirectly(field, value) {
            if (!iframe || !field || !value) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;
                injectHighlightStyles(doc);

                const page = doc.querySelector('.resume-page') || doc.body;
                let header = doc.querySelector('.resume-header');
                if (!header) {
                    header = doc.createElement('header');
                    header.className = 'resume-header';
                    page.insertBefore(header, page.firstChild);
                }
                let headerContent = header.querySelector('.header-content');
                if (!headerContent) {
                    headerContent = doc.createElement('div');
                    headerContent.className = 'header-content';
                    header.appendChild(headerContent);
                }

                // Helper to remove placeholder slot if present
                const removeSlot = (slotName) => {
                    const slot = doc.querySelector(`.live-slot-placeholder[data-slot="${slotName}"]`);
                    if (slot) slot.remove();
                };

                if (field === 'first_name' || field === 'last_name') {
                    removeSlot('name');
                    const storeState = (typeof ResumeStore !== 'undefined') ? ResumeStore.get() : {};
                    const fullName = [storeState.first_name || '', storeState.last_name || ''].filter(Boolean).join(' ') || value;
                    
                    let nameEl = headerContent.querySelector('.resume-name, .header-name, h1');
                    if (!nameEl) {
                        nameEl = doc.createElement('h1');
                        nameEl.className = 'resume-name';
                        headerContent.insertBefore(nameEl, headerContent.firstChild);
                    }
                    nameEl.textContent = fullName;
                    triggerElHighlight(nameEl);
                } else if (field === 'professional_title') {
                    removeSlot('title');
                    let titleEl = headerContent.querySelector('.resume-title, .header-title, p.resume-title');
                    if (!titleEl) {
                        titleEl = doc.createElement('p');
                        titleEl.className = 'resume-title';
                        const nameEl = headerContent.querySelector('.resume-name, .header-name, h1');
                        if (nameEl && nameEl.nextSibling) {
                            headerContent.insertBefore(titleEl, nameEl.nextSibling);
                        } else {
                            headerContent.appendChild(titleEl);
                        }
                    }
                    titleEl.textContent = value;
                    triggerElHighlight(titleEl);
                } else if (['email', 'phone', 'address', 'linkedin', 'github', 'portfolio', 'website'].includes(field)) {
                    removeSlot('contact');
                    let contactContainer = header.querySelector('.contact-info, .header-contact') || headerContent.querySelector('.contact-info, .header-contact');
                    if (!contactContainer) {
                        contactContainer = doc.createElement('div');
                        contactContainer.className = 'contact-info';
                        header.appendChild(contactContainer);
                    }

                    // Check if item for this field already exists
                    let item = contactContainer.querySelector(`.contact-item[data-field="${field}"]`);
                    if (!item) {
                        item = doc.createElement('span');
                        item.className = 'contact-item';
                        item.setAttribute('data-field', field);
                        contactContainer.appendChild(item);
                    }

                    // Icon map
                    const iconSvgMap = {
                        email: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>',
                        phone: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
                        address: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',
                        linkedin: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/></svg>',
                        github: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/></svg>',
                        portfolio: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
                        website: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>'
                    };

                    const icon = iconSvgMap[field] || '';
                    if (field === 'email') {
                        item.innerHTML = `${icon}<a href="mailto:${escapeDocHtml(value)}">${escapeDocHtml(value)}</a>`;
                    } else if (['linkedin', 'github', 'portfolio', 'website'].includes(field)) {
                        const label = field.charAt(0).toUpperCase() + field.slice(1);
                        const safeUrl = formatExternalUrl(value);
                        item.innerHTML = `${icon}<a href="${escapeDocHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
                    } else {
                        item.innerHTML = `${icon}${escapeDocHtml(value)}`;
                    }
                    attachExternalLinkDelegation(doc);
                    triggerElHighlight(item);
                } else if (field === 'photo') {
                    let photoContainer = header.querySelector('.header-photo');
                    let photoImg = header.querySelector('.profile-photo, .header-photo img, img.profile-photo');
                    if (value) {
                        if (photoImg) {
                            photoImg.src = value;
                            if (photoContainer) photoContainer.style.display = 'block';
                            triggerElHighlight(photoImg);
                        } else {
                            if (!photoContainer) {
                                photoContainer = doc.createElement('div');
                                photoContainer.className = 'header-photo';
                                header.appendChild(photoContainer);
                            }
                            photoContainer.innerHTML = `<img src="${escapeDocHtml(value)}" alt="Profile Photo" class="profile-photo">`;
                            photoContainer.style.display = 'block';
                            triggerElHighlight(photoContainer);
                        }
                    } else {
                        if (photoContainer) photoContainer.remove();
                        if (photoImg) photoImg.remove();
                    }
                } else if (field === 'summary') {
                    const slot = doc.querySelector('.live-slot-placeholder[data-slot="summary"]');
                    let sumSec = page.querySelector('[data-section-type="summary"]');
                    if (!sumSec) {
                        sumSec = doc.createElement('section');
                        sumSec.className = 'resume-section';
                        sumSec.setAttribute('data-section-type', 'summary');
                        sumSec.innerHTML = `
                            <h2 class="section-title">Professional Summary</h2>
                            <div class="section-content">
                                <div class="summary-text"></div>
                            </div>
                        `;
                        if (slot) {
                            slot.replaceWith(sumSec);
                        } else {
                            const nextSec = page.querySelector('.resume-section');
                            if (nextSec) {
                                page.insertBefore(sumSec, nextSec);
                            } else {
                                page.appendChild(sumSec);
                            }
                        }
                    } else if (slot) {
                        slot.remove();
                    }
                    const textEl = sumSec.querySelector('.summary-text') || sumSec;
                    textEl.innerHTML = formatBulletsToHtml(value);
                    triggerElHighlight(sumSec);
                }
            } catch (e) {
                console.warn('updateFieldDirectly error:', e);
            }
        }

        function updateSectionDirectly(section, data) {
            if (!iframe || !section || !Array.isArray(data) || data.length === 0) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;
                injectHighlightStyles(doc);

                const page = doc.querySelector('.resume-page') || doc.body;
                
                const slot = doc.querySelector(`.live-slot-placeholder[data-slot="${section}"]`);

                const sectionTitles = {
                    experience: 'Work Experience',
                    education: 'Education',
                    projects: 'Projects',
                    skills: 'Skills',
                    certifications: 'Certifications',
                    languages: 'Languages',
                    awards: 'Awards & Achievements',
                    volunteer: 'Volunteer Experience',
                    references: 'References'
                };

                let secEl = page.querySelector(`[data-section-type="${section}"]`);
                if (!secEl) {
                    secEl = doc.createElement('section');
                    secEl.className = 'resume-section';
                    secEl.setAttribute('data-section-type', section);
                    if (slot) {
                        slot.replaceWith(secEl);
                    } else {
                        page.appendChild(secEl);
                    }
                } else if (slot) {
                    slot.remove();
                }

                const title = sectionTitles[section] || (section.charAt(0).toUpperCase() + section.slice(1));
                let innerContent = '';

                if (section === 'experience') {
                    innerContent = data.map(renderDocExperienceEntry).join('');
                } else if (section === 'education') {
                    innerContent = data.map(renderDocEducationEntry).join('');
                } else if (section === 'skills') {
                    // If skills were already placed live one-by-one, ensure missing ones are added
                    const existingTags = secEl.querySelectorAll('.skill-tags .tag');
                    if (existingTags.length >= data.length && data.length > 0) {
                        triggerElHighlight(secEl);
                        return;
                    }
                    innerContent = renderDocSkillsHtml(data);
                } else if (section === 'projects') {
                    innerContent = data.map(renderDocProjectEntry).join('');
                } else if (section === 'certifications') {
                    innerContent = data.map(renderDocCertificationEntry).join('');
                } else if (section === 'awards') {
                    innerContent = data.map(item => {
                        const aObj = typeof item === 'string' ? { title: item } : (item || {});
                        const title = escapeDocHtml(aObj.title || aObj.name || '');
                        const issuer = aObj.issuer ? ` · ${escapeDocHtml(aObj.issuer)}` : '';
                        const date = aObj.date ? `<div class="entry-right"><span class="entry-date">${escapeDocHtml(aObj.date)}</span></div>` : '';
                        const desc = aObj.description ? `<div class="entry-description">${formatBulletsToHtml(aObj.description)}</div>` : '';
                        return `
                            <div class="entry">
                                <div class="entry-header">
                                    <div class="entry-left"><h3 class="entry-title">${title}</h3><p class="entry-subtitle">${issuer}</p></div>
                                    ${date}
                                </div>
                                ${desc}
                            </div>
                        `;
                    }).join('');
                } else if (section === 'languages') {
                    innerContent = renderDocLanguagesHtml(data);
                } else {
                    innerContent = data.map(item => `
                        <div class="entry">
                            <h3 class="entry-title">${escapeDocHtml(item.title || item.name || item.role || item.organization || '')}</h3>
                            ${item.description ? `<div class="entry-description">${escapeDocHtml(item.description)}</div>` : ''}
                        </div>
                    `).join('');
                }

                secEl.innerHTML = `
                    <h2 class="section-title">${title}</h2>
                    <div class="section-content">${innerContent}</div>
                `;

                attachExternalLinkDelegation(doc);
                triggerElHighlight(secEl);
            } catch (e) {
                console.warn('updateSectionDirectly error:', e);
            }
        }

        function addSkillDirectly(skill) {
            if (!iframe || !skill) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;
                injectHighlightStyles(doc);

                const page = doc.querySelector('.resume-page') || doc.body;

                const slot = doc.querySelector('.live-slot-placeholder[data-slot="skills"]');

                let secEl = page.querySelector('[data-section-type="skills"]');
                if (!secEl) {
                    secEl = doc.createElement('section');
                    secEl.className = 'resume-section';
                    secEl.setAttribute('data-section-type', 'skills');
                    secEl.innerHTML = `
                        <h2 class="section-title">Skills</h2>
                        <div class="section-content">
                            <div class="skills-grid"></div>
                        </div>
                    `;
                    if (slot) {
                        slot.replaceWith(secEl);
                    } else {
                        page.appendChild(secEl);
                    }
                } else if (slot) {
                    slot.remove();
                }

                let skillsGrid = secEl.querySelector('.skills-grid');
                if (!skillsGrid) {
                    let content = secEl.querySelector('.section-content');
                    if (!content) {
                        content = doc.createElement('div');
                        content.className = 'section-content';
                        secEl.appendChild(content);
                    }
                    skillsGrid = doc.createElement('div');
                    skillsGrid.className = 'skills-grid';
                    content.appendChild(skillsGrid);
                }

                const sName = typeof skill === 'string' ? skill : (skill.name || '');
                if (!sName || !sName.trim()) return;

                let category = normalizePreviewSkillCategory((typeof skill === 'object' && skill.category) ? skill.category : 'Technical Skills');

                const displayCat = category.replace(/_/g, ' ');
                const catSlug = category.toLowerCase().replace(/[^a-z0-9]/g, '');

                // Find existing category container by slug or normalized text
                let catEl = skillsGrid.querySelector(`[data-category-slug="${catSlug}"]`);
                if (!catEl) {
                    const catHeaders = skillsGrid.querySelectorAll('.skill-category-title');
                    for (const h of catHeaders) {
                        const hSlug = h.textContent.toLowerCase().replace(/[^a-z0-9]/g, '');
                        if (hSlug === catSlug || hSlug.includes(catSlug) || catSlug.includes(hSlug)) {
                            catEl = h.closest('.skill-category');
                            if (catEl) {
                                catEl.setAttribute('data-category-slug', catSlug);
                                break;
                            }
                        }
                    }
                }

                if (!catEl) {
                    catEl = doc.createElement('div');
                    catEl.className = 'skill-category';
                    catEl.setAttribute('data-category-slug', catSlug);
                    catEl.innerHTML = `
                        <h4 class="skill-category-title">${formatSkillCategoryTitle(displayCat)}</h4>
                        <div class="skill-tags"></div>
                    `;
                    skillsGrid.appendChild(catEl);
                }

                let tagsContainer = catEl.querySelector('.skill-tags');
                if (!tagsContainer) {
                    tagsContainer = doc.createElement('div');
                    tagsContainer.className = 'skill-tags';
                    catEl.appendChild(tagsContainer);
                }

                // Avoid duplicate tags
                const existingTags = tagsContainer.querySelectorAll('.tag');
                for (let t of existingTags) {
                    if (t.textContent.trim().toLowerCase() === sName.trim().toLowerCase()) {
                        return;
                    }
                }

                // Add new skill tag with live highlight animation
                const newTag = doc.createElement('span');
                newTag.className = 'tag template-field-highlight';
                newTag.textContent = sName.trim();
                tagsContainer.appendChild(newTag);

                try {
                    newTag.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                } catch (e) {}

                setTimeout(() => {
                    if (newTag) newTag.classList.remove('template-field-highlight');
                }, 2500);
            } catch (e) {
                console.warn('addSkillDirectly error:', e);
            }
        }

        function addSectionItemDirectly(section, item) {
            if (!iframe || !section || !item) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;
                injectHighlightStyles(doc);

                const page = doc.querySelector('.resume-page') || doc.body;

                const slot = doc.querySelector(`.live-slot-placeholder[data-slot="${section}"]`);

                const sectionTitles = {
                    experience: 'Work Experience',
                    education: 'Education',
                    projects: 'Projects',
                    skills: 'Skills',
                    certifications: 'Certifications',
                    languages: 'Languages',
                    awards: 'Honors & Awards',
                    volunteer: 'Volunteer Experience',
                    references: 'References'
                };

                let secEl = page.querySelector(`[data-section-type="${section}"]`);
                if (!secEl) {
                    secEl = doc.createElement('section');
                    secEl.className = 'resume-section';
                    secEl.setAttribute('data-section-type', section);
                    const title = sectionTitles[section] || (section.charAt(0).toUpperCase() + section.slice(1));
                    secEl.innerHTML = `
                        <h2 class="section-title">${title}</h2>
                        <div class="section-content"></div>
                    `;
                    if (slot) {
                        slot.replaceWith(secEl);
                    } else {
                        page.appendChild(secEl);
                    }
                } else if (slot) {
                    slot.remove();
                }

                let contentEl = secEl.querySelector('.section-content');
                if (!contentEl) {
                    contentEl = doc.createElement('div');
                    contentEl.className = 'section-content';
                    secEl.appendChild(contentEl);
                }

                let itemHtml = '';
                if (section === 'projects') {
                    const title = (item.title || '').trim().toLowerCase();
                    if (title && contentEl.innerText.toLowerCase().includes(title)) return;
                    itemHtml = renderDocProjectEntry(item);
                } else if (section === 'experience') {
                    if (item.company && contentEl.innerText.toLowerCase().includes(item.company.toLowerCase()) &&
                        item.position && contentEl.innerText.toLowerCase().includes(item.position.toLowerCase())) {
                        return;
                    }
                    itemHtml = renderDocExperienceEntry(item);
                } else if (section === 'education') {
                    if (item.institution && contentEl.innerText.toLowerCase().includes(item.institution.toLowerCase())) {
                        return;
                    }
                    itemHtml = renderDocEducationEntry(item);
                } else if (section === 'certifications') {
                    const cObj = typeof item === 'string' ? { name: item } : (item || {});
                    const cName = (cObj.name || cObj.title || '').trim();
                    if (cName && contentEl.innerText.toLowerCase().includes(cName.toLowerCase())) {
                        return;
                    }
                    itemHtml = renderDocCertificationEntry(cObj);
                } else if (section === 'awards') {
                    const aObj = typeof item === 'string' ? { title: item } : (item || {});
                    const aTitle = (aObj.title || aObj.name || '').trim();
                    if (aTitle && contentEl.innerText.toLowerCase().includes(aTitle.toLowerCase())) {
                        return;
                    }
                    const issuer = aObj.issuer ? ` · ${escapeDocHtml(aObj.issuer)}` : '';
                    const date = aObj.date ? `<div class="entry-right"><span class="entry-date">${escapeDocHtml(aObj.date)}</span></div>` : '';
                    const desc = aObj.description ? `<div class="entry-description">${formatBulletsToHtml(aObj.description)}</div>` : '';
                    itemHtml = `
                        <div class="entry">
                            <div class="entry-header">
                                <div class="entry-left"><h3 class="entry-title">${escapeDocHtml(aTitle)}</h3><p class="entry-subtitle">${issuer}</p></div>
                                ${date}
                            </div>
                            ${desc}
                        </div>
                    `;
                } else if (section === 'languages') {
                    let langList = contentEl.querySelector('.languages-list');
                    if (!langList) {
                        langList = doc.createElement('div');
                        langList.className = 'languages-list';
                        langList.style.cssText = 'display: flex; flex-wrap: wrap; gap: 8px;';
                        contentEl.appendChild(langList);
                    }
                    const lObj = typeof item === 'string' ? { name: item } : (item || {});
                    const lName = (lObj.name || '').trim();
                    if (langList.innerText.toLowerCase().includes(lName.toLowerCase())) return;
                    const tag = doc.createElement('span');
                    tag.className = 'tag template-field-highlight';
                    tag.textContent = `${lName}${lObj.fluency ? ` (${lObj.fluency})` : ''}`;
                    langList.appendChild(tag);
                    triggerElHighlight(tag);
                    return;
                } else {
                    itemHtml = `
                        <div class="entry">
                            <h3 class="entry-title">${escapeDocHtml(item.title || item.name || item.role || item.organization || '')}</h3>
                            ${item.description ? `<div class="entry-description">${escapeDocHtml(item.description)}</div>` : ''}
                        </div>
                    `;
                }

                if (!itemHtml) return;

                const tempDiv = doc.createElement('div');
                tempDiv.innerHTML = itemHtml.trim();
                const newEntry = tempDiv.firstElementChild;
                if (newEntry) {
                    newEntry.classList.add('template-field-highlight');
                    contentEl.appendChild(newEntry);
                    attachExternalLinkDelegation(doc);
                    triggerElHighlight(newEntry);
                }
            } catch (e) {
                console.warn('addSectionItemDirectly error:', e);
            }
        }

        function removeSectionSlot(section) {
            if (!iframe || !section) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;
                const slot = doc.querySelector(`.live-slot-placeholder[data-slot="${section}"]`);
                if (slot) slot.remove();
            } catch (e) {}
        }

        function cleanupUnusedSlots() {
            if (!iframe) return;
            try {
                const doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) return;
                doc.querySelectorAll('.live-slot-placeholder').forEach(s => s.remove());
            } catch (e) {}
        }

        PreviewManager.setLiveExtractionActive = setLiveExtractionActive;
        PreviewManager.removeSectionSlot = removeSectionSlot;
        PreviewManager.cleanupUnusedSlots = cleanupUnusedSlots;
        PreviewManager.forceUpdatePreview = forceUpdatePreview;
        PreviewManager.prepareForLiveExtraction = prepareForLiveExtraction;
        PreviewManager.updateFieldDirectly = updateFieldDirectly;
        PreviewManager.updateSectionDirectly = updateSectionDirectly;
        PreviewManager.addSectionItemDirectly = addSectionItemDirectly;
        PreviewManager.addSkillDirectly = addSkillDirectly;
        PreviewManager.highlightField = triggerElHighlight;
    }

    function refresh(immediate = false) {
        if (immediate && PreviewManager.forceUpdatePreview) {
            PreviewManager.forceUpdatePreview();
        } else if (updatePreview) {
            updatePreview();
        }
    }

    return { 
        init, 
        refresh,
        setLiveExtractionActive: (active) => {
            if (PreviewManager.setLiveExtractionActive) {
                PreviewManager.setLiveExtractionActive(active);
            }
        },
        removeSectionSlot: (section) => {
            if (PreviewManager.removeSectionSlot) {
                PreviewManager.removeSectionSlot(section);
            }
        },
        cleanupUnusedSlots: () => {
            if (PreviewManager.cleanupUnusedSlots) {
                PreviewManager.cleanupUnusedSlots();
            }
        },
        prepareForLiveExtraction: () => {
            if (PreviewManager.prepareForLiveExtraction) {
                PreviewManager.prepareForLiveExtraction();
            }
        },
        updateFieldDirectly: (field, value) => {
            if (PreviewManager.updateFieldDirectly) {
                PreviewManager.updateFieldDirectly(field, value);
            }
        },
        updateSectionDirectly: (section, data) => {
            if (PreviewManager.updateSectionDirectly) {
                PreviewManager.updateSectionDirectly(section, data);
            }
        },
        addSectionItemDirectly: (section, item) => {
            if (PreviewManager.addSectionItemDirectly) {
                PreviewManager.addSectionItemDirectly(section, item);
            }
        },
        addSkillDirectly: (skill) => {
            if (PreviewManager.addSkillDirectly) {
                PreviewManager.addSkillDirectly(skill);
            }
        },
        highlightField: (field) => {
            if (PreviewManager.highlightField) {
                PreviewManager.highlightField(field);
            }
        }
    };
})();
