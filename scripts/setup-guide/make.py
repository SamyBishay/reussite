from reportlab import rl_config
rl_config.useA85 = False  # Keep image data binary.

from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak, Image, Table, TableStyle
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
d='/usr/share/fonts/liberation-sans-fonts/LiberationSans-'
for n,f in [('R','Regular'),('B','Bold'),('I','Italic'),('BI','BoldItalic')]:
    pdfmetrics.registerFont(TTFont('L'+n,d+f+'.ttf'))
pdfmetrics.registerFontFamily('L',normal='LR',bold='LB',italic='LI',boldItalic='LBI')
ink=HexColor('#1F2E2E'); acc=HexColor('#2D6A67')
B=ParagraphStyle('b',fontName='LR',fontSize=11.5,leading=16,textColor=ink,spaceAfter=6)
H1=ParagraphStyle('h1',parent=B,fontName='LB',fontSize=25,leading=30,textColor=acc,spaceAfter=10)
H2=ParagraphStyle('h2',parent=B,fontName='LB',fontSize=15,leading=19,textColor=acc,spaceBefore=14,spaceAfter=6)
H3=ParagraphStyle('h3',parent=B,fontName='LB',fontSize=11.5,spaceBefore=8,spaceAfter=3)
LI=ParagraphStyle('li',parent=B,leftIndent=16,bulletIndent=2,spaceAfter=3)
Q=ParagraphStyle('q',parent=B,fontName='LI',leftIndent=14,rightIndent=8,backColor=HexColor('#E8F2F0'),borderPadding=6,spaceBefore=4,spaceAfter=10)
N=ParagraphStyle('n',parent=B,fontSize=10,textColor=HexColor('#4E5D5C'))
s=[]
def p(t,st=B): s.append(Paragraph(t,st))
def ol(items):
    for i,t in enumerate(items,1): s.append(Paragraph(t,LI,bulletText=f'{i}.'))
URL='https://reussite.rudolphem.workers.dev'
def link(path, label):
    return f'<a href="{URL}{path}" color="#2D6A67"><u>{label}</u></a>'

p('Réussite on your phone', H1)
p(f'{link("/", "Open Réussite")} and tap <b>Play the first card</b>. Your to-dos are cards. Two setup cards get you ready to play your own.')
p('Card 1 of 2   /   Install Réussite', H2)

def line(text, style=B):
    return Paragraph(text, style)

steps = [
    line('iPhone or iPad', H3),
    line('In Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>. Keep <b>Open as Web App</b> on and tap <b>Add</b>.'),
    line('Open the new Réussite icon. Cards added in Safari stay in Safari.', N),
    line('Android', H3),
    line('In Chrome, tap <b>Install</b>. If you don’t see it, open the three-dot menu and choose <b>Install app</b> or <b>Add to Home screen</b>.'),
    line('Open the new Réussite icon.', N),
    line('Opened a link inside another app?', H3),
    line('Tap <b>Copy link</b>. Open Safari or Chrome and put the link in the address bar.'),
]
picture = Image('public/manual/shots/en-light/onboarding.png', width=145, height=145*800/375)
table = Table([[steps, picture]], colWidths=[308, 155], hAlign='LEFT')
table.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'), ('LEFTPADDING',(0,0),(0,0),0)]))
s.append(table)
p('Card 2 of 2   /   Open your deck', H2)
p('<b>New here?</b> Tap <b>Get started</b>. On Home, type one thing you want to do. Try “call the bank tomorrow”. You can stop here. Réussite works offline, without an account.')
p('<b>Already have a deck?</b> Tap <b>I already use Réussite</b>. Scan or type your recovery key from the other device.')
p('Using a laptop too?', H2)
p(f'{link("/", "Open Réussite on your laptop")}. In Chrome or Edge, use the install icon in the address bar. In Firefox, bookmark the page.')
p('To share one deck, open <b>Settings → Sync &amp; devices</b> on the device with your cards. Start sync and keep the recovery key somewhere safe. Use it on your second device to open the same deck.')
p(link('/manual/sync-and-recovery', 'Help with sync and recovery'), N)

s.append(PageBreak())
p('Optional   /   Plan with a chat app', H1)
p('When you deal your day, <b>Connect my AI app</b> opens the guide. Choose <b>Maybe later</b> to hide the offer. The guide is always in <b>Settings → How Réussite understands you</b>.')
p('Four cards to connect your app', H2)
ol([
    '<b>Check access.</b> Pick your app and check that your account supports a custom connector. Turning it on starts sync and gives the relay your deck’s key. Whoever runs the relay can read your whole deck. Switching it off signs out all connected apps. It cannot undo past access.',
    '<b>Copy the address.</b> Open the link for your chat app. Add Réussite as a custom connector. Come back to Réussite when the sign-in page asks for a code.',
    '<b>Tap I need the code.</b> Enter it on the sign-in page. It works once for 15 minutes. If it expires, tap <b>New code</b>. Return to Réussite and tap <b>I entered the code</b>.',
    '<b>Copy the question</b> into your chat. Look for <b>Connected</b> in Réussite, then save your recovery key if asked.',
])
p('<b>Interrupted?</b> Tap <b>Finish later</b>. Pick up the same card in Settings or under the bell’s <b>Next steps</b>. Your phone remembers the card. It never saves the pairing code.')
p('An example with Claude', H2)
p('Open a chat with Réussite enabled. Type or dictate what’s on your mind, in any order.')
s.append(Spacer(1, 6))
p('“Call the bank tomorrow. The visa photos are due Friday. Choir is Wednesday at 19:30. I’m also trying to decide whether to move. Check my deck first, then help me sort this out.”', Q)
p('Check the suggested cards and dates. You can ask for one question at a time. The move could become a decision to work through separately.')
p('<b>What changes?</b> A single small edit can go straight into your deck. Larger changes and edits to Memory wait for your agreement. Private notes stay out of the chat. You can ask to undo a change.')
p('When you’re ready to start, ask for one first move. For the bank call, that might be opening your contacts and finding the bank’s number.')
p('Prefer to stay in Réussite?', H2)
p('Use the box on Home to type or dictate one line at a time. Open Today to see what comes first.')
p(link('/manual/', 'Read the manual')+'     /     '+link('/manual/fr/', 'Lire le manuel en français'), N)

def foot(c,doc):
    c.saveState()
    c.setFont('LR',9)
    c.setFillColor(acc)
    c.drawString(54,30,'Réussite   /   '+URL)
    c.drawRightString(A4[0]-54,30,str(doc.page))
    c.restoreState()

SimpleDocTemplate('docs/setup-guide.en.pdf',pagesize=A4,leftMargin=54,rightMargin=54,topMargin=44,bottomMargin=48,title='Réussite setup guide',author='').build(s,onFirstPage=foot,onLaterPages=foot)
