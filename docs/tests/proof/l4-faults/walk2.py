from walk import *
F['tags_phone_sideways']=[(H,'        {rotateMessage ? (','        {freeList && <button type="button"># Tags</button>}\n        {rotateMessage ? (')]
F['tag_clear_phone_sideways']=[(H,'{selectedTags.length > 0 && <PickedTags','{!freeList && selectedTags.length > 0 && <PickedTags')]
F['clean']=[(H,'          /* Nothing of the list is mounted','          /* Nothing  of the list is mounted')]
T_='the Facts page has no|a hashtag tapped'
GREP={k:T_ for k in ['tags_phone_sideways','tag_clear_phone_sideways','tags_button','tags_list','tags_list_sideways','tag_not_shown','tag_not_shown_sideways','tag_clears_all','tag_not_filtering','clean']}
