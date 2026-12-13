"""Builds the Business Suite pages (public/*.html) from the designed prototype.
Each page keeps the designed sidebar; its <main> is filled live by assets/suite-*.js.
Run: python3 tools/build_pages.py <prototype folder> <public folder>"""
import re, sys, os, shutil, html
SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(os.path.join(OUT, 'assets', 'fonts'), exist_ok=True)

# page file -> (module, title)
PAGES = {
  'index.html': ('overview', 'Overview'), 'Notifications.html': ('notifications', 'Notifications'),
  'Pos.html': ('pos', 'Point of Sale'), 'PosClose.html': ('posclose', 'Cash register'), 'Orders.html': ('orders', 'Orders'),
  'Returns.html': ('returns', 'Returns & store credit'), 'Availability.html': ('availability', 'Online store availability'),
  'Promotions.html': ('promotions', 'Promotions'), 'Customers.html': ('customers', 'Customers'), 'Email.html': ('marketing', 'Marketing'),
  'Product.html': ('products', 'Products'), 'Inventory.html': ('inventory', 'Inventory'), 'Fulfil.html': ('fulfilment', 'Fulfilment'),
  'PhoneFulfil.html': ('fulfilment', 'Fulfilment'), 'PhoneOrder.html': ('fulfilment', 'Fulfilment'),
  'Money.html': ('finance', 'Finance'), 'Reports.html': ('reports', 'Reports'), 'Team.html': ('team', 'Team management'),
  'Roles.html': ('roles', 'Roles & permissions'), 'Audit.html': ('audit', 'Audit logs'), 'Integrations.html': ('integrations', 'Integrations'),
  'Settings.html': ('settings', 'Settings'),
}
# planning pages stay as designed (they describe the system, they are not screens)
DOCS = {'Data.html': 'Data, phases and decisions', 'Functions.html': 'Backend functions', 'Modules.html': 'All modules'}
HREF_MODULE = {f: m for f, (m, _) in PAGES.items()}

src_index = open(os.path.join(SRC, 'index.html')).read()
nav = src_index[src_index.find('<div class="shell-nav">'):src_index.find('</nav></div></div>') + len('</nav></div></div>')]
nav = re.sub(r'<span class="sc-interp">(.*?)</span>', r'\1', nav, flags=re.S)
# counts and dots are drawn live; the sample ones go
nav = re.sub(r'<span class="nv-dot"[^>]*></span>', '', nav)
nav = re.sub(r'<span class="num nv-wide" style="min-width: 20px;[^"]*">\d+</span>', '', nav)
nav = re.sub(r'<span aria-hidden="true" class="nv-badge">\d+</span>', '<span aria-hidden="true" class="nv-badge" data-count="notifications" hidden></span>', nav)
nav = re.sub(r'aria-label="([^",]+), \d+ new"', r'aria-label="\1"', nav)
nav = nav.replace('aria-label="Notifications, 5 unread"', 'aria-label="Notifications"')
# each link knows its module, so the Suite can hide what a role cannot open
def tag_link(m):
    a = m.group(0); href = re.search(r'href="([^"]*)"', a).group(1)
    mod = HREF_MODULE.get(href)
    return a.replace('<a class="nv-i"', f'<a class="nv-i" data-module="{mod}"', 1) if mod else a
nav = re.sub(r'<a class="nv-i"[^>]*>', tag_link, nav)
# the signed-in person comes from the login
nav = re.sub(r'>JR</span>', ' data-me="initials">··</span>', nav, count=1)
nav = re.sub(r'<b style="font-size: 13px; color: var\(--nav-ink\);">[^<]+</b>', '<b style="font-size: 13px; color: var(--nav-ink);" data-me="name">Signing in…</b>', nav, count=1)
nav = re.sub(r'(<span style="font-size: 12px; color: var\(--nav-muted\);">)Owner(</span>)', r'\1<span data-me="role"></span>\2', nav, count=1)
nav = nav.replace('href="SignIn.html" aria-label="Sign out"', 'href="SignIn.html" aria-label="Sign out" data-signout')
nav = nav.replace('aria-current="page"', 'aria-current="false"')

head_src = open(os.path.join(SRC, 'Orders.html')).read()
head = head_src[:head_src.find('</head>')]
head = re.sub(r'<link rel="preconnect"[^>]*>\s*', '', head)
head = re.sub(r'<link rel="stylesheet" href="https://fonts.googleapis.com[^>]*>\s*', '', head)
head = re.sub(r'<title>.*?</title>', '<title>{title} · UBANI Business Suite</title>', head, flags=re.S)
head = head.replace('assets/ubani.css', 'assets/ubani.css?v={v}').replace('assets/site.css', 'assets/site.css?v={v}')
head += '<link rel="stylesheet" href="assets/suite.css?v={v}">\n<meta name="robots" content="noindex, nofollow">\n'
SCRIPTS = '''<div id="pop-root"></div><div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
<script src="assets/config.js?v={v}"></script>
<script src="assets/rules.js?v={v}"></script>
<script src="assets/memory-db.js?v={v}"></script>
<script src="assets/shell.js?v={v}"></script>
<script src="assets/suite-core.js?v={v}"></script>
<script src="assets/suite-sales.js?v={v}"></script>
<script src="assets/suite-ops.js?v={v}"></script>
<script src="assets/suite-admin.js?v={v}"></script>
'''
V = '31'
def page(fname, module, title, main_html, with_nav=True):
    n = nav
    href_cur = 'Fulfil.html' if fname.startswith('Phone') else ('Pos.html' if fname == 'PosClose.html' else ('Orders.html' if fname == 'Returns.html' else fname))
    n = n.replace(f'href="{href_cur}" aria-current="false"', f'href="{href_cur}" aria-current="page"')
    body = (f'<body data-page="{module}" data-file="{fname}">\n<div id="dc-root"><div class="sc-host"><div class="app" data-theme="light">\n'
            + (f'  {n}\n' if with_nav else '') + main_html + '\n</div></div></div>\n' + SCRIPTS.replace('{v}', V) + '</body>\n</html>\n')
    return head.replace('{title}', html.escape(title)).replace('{v}', V) + '</head>\n' + body

for fname, (module, title) in PAGES.items():
    main = f'  <main class="main" id="main" data-module="{module}" aria-busy="true"><div class="loading"><span class="spin" aria-hidden="true"></span>Loading {html.escape(title.lower())}…</div></main>'
    open(os.path.join(OUT, fname), 'w').write(page(fname, module, title, main))
for fname, title in DOCS.items():
    s = open(os.path.join(SRC, fname)).read()
    s = re.sub(r'<span class="sc-interp">(.*?)</span>', r'\1', s, flags=re.S)
    m = s[s.find('<main'):s.rfind('</main>') + 7] if '<main' in s else s[s.find('<body'):]
    if not m.startswith('<main'):
        inner = s[s.find('<div class="app"'):]
        inner = inner[inner.find('>') + 1:inner.rfind('</div></div></div>')]
        m = f'<main class="main" id="main" data-module="doc" data-static="1">{inner}</main>'
    else:
        m = m.replace('<main class="main"', '<main class="main" id="main" data-module="doc" data-static="1"', 1)
    open(os.path.join(OUT, fname), 'w').write(page(fname, 'doc', title, m))
signin = '''  <main class="main signin" id="main" data-module="signin" aria-busy="true"><div class="loading"><span class="spin" aria-hidden="true"></span>Loading…</div></main>'''
open(os.path.join(OUT, 'SignIn.html'), 'w').write(page('SignIn.html', 'signin', 'Sign in', signin, with_nav=False))
for f in ['ubani.css', 'site.css']:
    shutil.copy(os.path.join(SRC, 'assets', f), os.path.join(OUT, 'assets', f))
print('pages:', len(PAGES) + len(DOCS) + 1)
