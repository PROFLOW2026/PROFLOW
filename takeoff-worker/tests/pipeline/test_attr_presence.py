from takeoff_worker.classify.attr_presence import may_auto_confirm_presence, resolve_attr_presence, resolve_dynamic_presence


def test_plain_block_empty_fingerprint_is_not_applicable():
    assert resolve_attr_presence(attribs_expected=False, attribs_extracted=False, attribs_unreadable=False) == "not_applicable"
    assert may_auto_confirm_presence("not_applicable", "not_applicable") is True


def test_unreadable_attribs_block_auto_confirm():
    assert resolve_attr_presence(attribs_expected=True, attribs_extracted=False, attribs_unreadable=True) == "unreadable"
    assert may_auto_confirm_presence("unreadable", "not_applicable") is False


def test_dynamic_without_xdata_is_unreadable():
    assert resolve_dynamic_presence(is_dynamic=True, visibility_resolved=False, xdata_missing=True) == "unreadable"
    assert may_auto_confirm_presence("not_applicable", "unreadable") is False
