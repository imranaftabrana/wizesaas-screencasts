SATCB.Widgets.CartDiscounts = (function (obj) {

    // Port of the original app's initCartDiscounts . Loaded by the core when Volume Discounts or Frequently
    // Bought Together is on. On any page with a cart checkout button (cart page, cart drawers, SATCB's cart slider) it
    // asks /Home/GetCartTotalDiscount for the discount, shows the cart subtotal crossed out with the discounted total next
    // to it, and makes those checkout buttons create the discount code (/Home/AddCartDiscount) before going to checkout.

    var $ = SATCB.$;
    var data = (SATCB.WidgetSettings && SATCB.WidgetSettings.data) || {};
    var vd = data.volumeDiscountsSettings || null;
    var fbt = data.frequentlyBoughtTogetherSettings || null;
    var vdEnabled = !!(vd && vd.enabled === true && vd.groups && vd.groups.length);
    var fbtEnabled = !!(fbt && fbt.enabled === true);
    var fbtStorageKey = 'satcb-' + satcb_shop + '-frequentlyBoughtTogether';

    // Volume Discounts settings win over Frequently Bought Together ones, as in the original app.
    var pick = function (getter, fallback) {
        var value = (vdEnabled && getter(vd)) || (fbtEnabled && getter(fbt));
        return value || fallback;
    };
    var checkoutButtonsSelector = pick(function (m) { return m.checkoutButtonsSelector; }, '');
    var cartSubtotalSelector = pick(function (m) { return m.cartSubtotalSelector; }, '');
    var fallbackTitle = pick(function (m) { return m.translations && m.translations.discountedSubtotal; }, 'Discounted Total:');
    var preparingCheckoutText = pick(function (m) { return m.translations && m.translations.preparingCheckout; }, '');

    //#region Helpers

    var money = function (amount) {
        return SATCB.formatMoney(amount, satcb_moneyFormat);
    };

    // Amounts from the backend are in the store currency; show them in the shopper's currency.
    var currencyRate = function () {
        return (window.Shopify && Shopify.currency && parseFloat(Shopify.currency.rate)) || 1;
    };

    // Frequently Bought Together bundles added in the last 10 hours (original getFBTStorage).
    obj.getFBTStorage = function () {
        var stored = [];
        try { stored = JSON.parse(localStorage.getItem(fbtStorageKey)) || []; } catch (e) { stored = []; }
        var fresh = $.grep(stored, function (x) { return x && (new Date() - new Date(x.timestamp)) / 3600000 <= 10; });
        if (fresh.length !== stored.length) {
            try {
                fresh.length ? localStorage.setItem(fbtStorageKey, JSON.stringify(fresh)) : localStorage.removeItem(fbtStorageKey);
            } catch (e) { }
        }
        return fresh;
    };

    // Original (pre-discount-code) prices are sent too: once a SATCB code is on the cart, price/line_price/total_price
    // already include it, and working the discount out from them would count it twice.
    var cartPayload = function (cart, fbtDiscounts) {
        return JSON.stringify({
            shop: satcb_shop,
            currencyRate: currencyRate(),
            cart: {
                item_count: cart.item_count, total_price: cart.total_price, original_total_price: cart.original_total_price,
                items: $.map(cart.items || [], function (i) {
                    return { product_id: i.product_id, variant_id: i.variant_id, quantity: i.quantity, price: i.price, line_price: i.line_price, original_price: i.original_price, original_line_price: i.original_line_price };
                })
            },
            fbtDiscounts: fbtDiscounts
        });
    };

    // Is one of our discount codes (SATCB_...) already applied to the cart? Then the theme's subtotal already shows
    // the discounted amount, and Shopify shows the code on the cart lines.
    var hasSatcbCode = function (cart) {
        var isOurs = function (title) { return typeof title === 'string' && title.toUpperCase().indexOf('SATCB_') === 0; };
        var found = false;
        $.each(cart.cart_level_discount_applications || [], function (i, d) { if (isOurs(d.title) || isOurs(d.code)) found = true; });
        $.each(cart.discount_codes || [], function (i, d) { if (isOurs(d.code)) found = true; });
        $.each(cart.items || [], function (i, item) {
            $.each(item.line_level_discount_allocations || [], function (j, a) {
                if (a.discount_application && (isOurs(a.discount_application.title) || isOurs(a.discount_application.code))) found = true;
            });
            $.each(item.discounts || [], function (j, d) { if (isOurs(d.title)) found = true; });
        });
        return found;
    };
    obj.hasSatcbCode = hasSatcbCode;

    var postJson = function (path, body) {
        return $.ajax({ url: SATCB.envFor('cartDiscounts') + path, type: 'POST', contentType: 'application/json', dataType: 'json', data: body });
    };

    // Creates the discount code for the current cart, then goes to checkout (with the code when there is one).
    // Also used by the widgets' "Go to checkout".
    obj.checkoutWithDiscount = function () {
        var fbtDiscounts = obj.getFBTStorage();
        SATCB.Helpers.getCart().done(function (cart) {
            postJson('/Home/AddCartDiscount', cartPayload(cart, fbtDiscounts)).done(function (result) {
                if (result && result.success && result.discountCode) {
                    try { fetch('/discount/' + encodeURIComponent(result.discountCode)); } catch (e) { }
                    SATCB.Helpers.gotoCheckout(result.discountCode);
                }
                else {
                    SATCB.Helpers.gotoCheckout();
                }
            }).fail(function () {
                SATCB.Helpers.gotoCheckout();
            });
        });
    };

    //#endregion Helpers

    //#region Checkout buttons and subtotals

    var CHECKOUT_BUTTONS = '.satcb-cs .satcb-cs-checkout-btn, .satcb-cs-checkout-btn, [name=checkout], form[action="/checkout"] [type="submit"], form[action="/checkout"] button.checkout-button, form[action="/cart"] a[href*="/checkout"], .mini-cart a[href="/checkout"], .minicart a[href="/checkout"], .header-cart a[href="/checkout"], #cart_content a[href="/checkout"], .cart-popup-content a[href="/checkout"], .atc-banner--container a[href="/checkout"]:visible, .js-popup-cart-ajax a[href="/checkout"], .qsc-cart a[href="/checkout"], #checkout--success a[href="/checkout"]:visible, #dropdown-cart button.btn, .navmenu-shopping-cart button[onclick*=checkout], .etp-cartNotEmpty a[href="/checkout"], .etp-modal-popup a[href="/checkout"]';

    var SUBTOTAL_SELECTORS = [".satcb-cs-total", ".cart-subtotal__price", ".one-third > .ajaxcart__subtotal", ".cart-subtotal--price > small", ".cart__subtotal:not(.h3)", ".cart__subtotal-price", ".ajaxcart__subtotal .one-third", ".cart-drawer__subtotal-number", ".Cart__Checkout span[data-money-convertible]", ".drawer__footer .ajaxcart__price", ".cart-recap__price-line-price", ".mini-cart__recap-price-line span[data-money-convertible]", "#StickySubtotal", "span[data-cart-subtotal]", ".cart--total--price", ".ajaxcart__price", ".ajaxcart__footer-total > .money", ".cart__footer-total > .money", "#ajaxifyCart > form > .ajaxifyCart--row > span > span.money", "#basket-right > h4 > span.money", ".cart-subtotal > span.money", ".cart-title-total > span.money", ".subtotal > .price", ".cart__subtotal.money", ".subtotal_amount > strong > span > .money", ".cart_subtotal span.right", "form:not([action='/cart/add']) .cart-price .money", "form .wh-original-price", ".mini-cart .wh-original-price", ".minicart .total-price", ".atc-subtotal--price", ".wh-original-cart-total > span.money", "#dropdown-cart .total .price", ".h3.cart__subtotal > span[data-cart-subtotal]"];

    // Same filter as the original app: only buttons that belong to a cart (page form or a known drawer/popup).
    var isCartCheckoutButton = function (el) {
        if (checkoutButtonsSelector) {
            try {
                if ($(checkoutButtonsSelector).filter(function () { return $(this).is(el); }).length) {
                    return true;
                }
            } catch (e) { }
        }
        // A button can belong to a form it isn't inside (form="cart-form", e.g. Horizon's cart page): el[0].form.
        var $form = el[0] && el[0].form ? $(el[0].form) : el.closest('form');
        var action = $form.attr('action');
        var lang = $('html').attr('lang');
        var inCartForm = $form.length && (action === '/cart' || action === (lang ? '/' + lang : '') + '/cart' || action === '/checkout' || (action !== undefined && action.indexOf('/cart?') !== -1));
        var inDrawer = el.hasClass('satcb-cs-checkout-btn') || el.closest('.mini-cart, .minicart, .header-cart, #cart_content, .cart-popup-content, .atc-banner--container, .qsc-cart, #checkout--success, .js-popup-cart-ajax, #dropdown-cart, .navmenu-shopping-cart, .etp-cartNotEmpty, .etp-modal-popup, .cart-widget-side').length > 0;
        return inCartForm || inDrawer;
    };

    var subtotalSelector = function () {
        if (cartSubtotalSelector) {
            return cartSubtotalSelector;
        }
        return $.grep(SUBTOTAL_SELECTORS, function (s) { return $(s).length > 0; }).join(', ');
    };

    // Finds (or adds) the subtotal element for a checkout button. Each subtotal is used once.
    var subtotalFor = function (el) {
        var selector = subtotalSelector();
        var $subtotal = $();
        try {
            $subtotal = selector ? $(selector).not('.satcb-discountProcessed').first() : $();
        } catch (e) { }
        if ($subtotal.length) {
            return $subtotal;
        }

        var $container = el.parent().hasClass('button-group') ? el.parent().parent() : el.parent();
        if ($container.find('.satcb-subtotal-fallback').length) {
            return $();
        }
        var $fallback = $('<div class="satcb-subtotal-fallback satcb-widget"><span class="satcb-subtotal-fallback-title"></span><span class="satcb-subtotal-fallback-price"></span></div>');
        $fallback.find('.satcb-subtotal-fallback-title').text(SATCB.t(fallbackTitle));
        // A button inside a horizontal flex row (e.g. Dawn's .cart__ctas) would get the total squeezed beside it,
        // wrapping "Discounted total" over two lines: put the total above that row instead.
        var parentStyle = el.parent().length ? window.getComputedStyle(el.parent()[0]) : null;
        var inFlexRow = parentStyle && /flex/.test(parentStyle.display) && !/column/.test(parentStyle.flexDirection);
        if (el.parent().hasClass('button-group') || inFlexRow) {
            el.parent().before($fallback);
        }
        else {
            el.before($fallback);
        }
        return $fallback.find('.satcb-subtotal-fallback-price');
    };

    var showDiscountedSubtotal = function ($subtotal, totalPrice, totalDiscount) {
        var rate = currencyRate();
        var $discounted = $subtotal.clone().removeClass('satcb-cs-total money satcb-discountProcessed').addClass('satcb-cartSubtotalDiscounted satcb-widget');
        $subtotal.css('text-decoration', 'line-through');
        $subtotal.siblings('.satcb-cartSubtotalDiscounted').remove();
        $subtotal.after($discounted);
        $discounted.html(money((totalPrice - totalDiscount) * rate));

        if ($subtotal.hasClass('satcb-subtotal-fallback-price')) {
            $subtotal.closest('.satcb-subtotal-fallback').show();
            $subtotal.html(money(totalPrice * rate));
        }
    };

    // Express checkout buttons can't be intercepted, so apply the code to the session up front.
    var preApplyForDynamicCheckout = function (cart, fbtDiscounts) {
        var attempts = 0;
        var timer = setInterval(function () {
            attempts++;
            var hasDynamicButtons = $("#dynamic-checkout-cart:visible div[role=button], #dynamic-checkout-cart:visible iframe").length > 0;
            if (hasDynamicButtons && !$('#satcbDiscountFrame').length && !obj._dynamicCheckoutApplied) {
                obj._dynamicCheckoutApplied = true;
                postJson('/Home/AddCartDiscount', cartPayload(cart, fbtDiscounts)).done(function (result) {
                    if (result && result.success && result.discountCode && !$('#satcbDiscountFrame').length) {
                        $('<iframe id="satcbDiscountFrame" style="display: none"></iframe>').attr('src', '/discount/' + encodeURIComponent(result.discountCode)).appendTo('body');
                    }
                });
            }
            if (hasDynamicButtons || attempts > 10) {
                clearInterval(timer);
            }
        }, 1000);
    };

    var tick = function () {
        var fbtDiscounts = fbtEnabled ? obj.getFBTStorage() : [];
        // With only Frequently Bought Together there's nothing to discount until a bundle was added.
        if (!vdEnabled && !fbtDiscounts.length) {
            setTimeout(tick, 1000);
            return;
        }

        var buttons = [];
        try {
            $(CHECKOUT_BUTTONS + (checkoutButtonsSelector ? ', ' + checkoutButtonsSelector : '')).each(function () {
                var el = $(this);
                if (el.attr('data-satcb-cart-discount') === undefined && isCartCheckoutButton(el)) {
                    buttons.push(el);
                }
            });
        } catch (e) { }

        if (!buttons.length) {
            setTimeout(tick, 1000);
            return;
        }

        SATCB.Helpers.getCart().done(function (cart) {
            postJson('/Home/GetCartTotalDiscount', cartPayload(cart, fbtDiscounts)).done(function (result) {
                var totalDiscount = result && result.success ? parseFloat(result.totalDiscount) || 0 : 0;

                // Our code already applied: the theme's subtotal is already discounted, so no second "Discounted Total"
                // (original subtracted the discount again here). Checkout buttons still refresh the code.
                var codeApplied = hasSatcbCode(cart);

                $.each(buttons, function (i, el) {
                    el.attr('data-satcb-cart-discount', totalDiscount);
                    if (totalDiscount <= 0) {
                        return;
                    }

                    if (!codeApplied) {
                        var $subtotal = subtotalFor(el);
                        if ($subtotal.length) {
                            $subtotal.addClass('satcb-discountProcessed');
                            showDiscountedSubtotal($subtotal, parseFloat(result.totalPrice) || 0, totalDiscount);
                        }
                    }

                    // Capture phase, so it runs before the theme's own checkout handlers. Attached once per button
                    // (the cart can be re-checked after it changes, see obj.refresh).
                    if (el[0].satcbCartDiscountListener) {
                        return;
                    }
                    el[0].satcbCartDiscountListener = true;
                    el[0].addEventListener('click', function (e) {
                        if (parseFloat(el.attr('data-satcb-cart-discount')) > 0) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.stopImmediatePropagation();
                            if (preparingCheckoutText) {
                                var preparingText = SATCB.t(preparingCheckoutText);
                                el.is('input') ? el.val(preparingText) : el.text(preparingText);
                            }
                            obj.checkoutWithDiscount();
                        }
                    }, true);
                });

                if (totalDiscount > 0) {
                    preApplyForDynamicCheckout(cart, fbtDiscounts);
                }
            }).always(function () {
                setTimeout(tick, 1000);
            });
        });
    };

    //#endregion Checkout buttons and subtotals

    // Called by the core when the cart changes: clear the discounted totals so the next check works them out again
    // for the new cart (the original app's cartChanged did the same).
    obj.refresh = function () {
        $('.satcb-cartSubtotalDiscounted, .satcb-subtotal-fallback').remove();
        $('.satcb-discountProcessed').css('text-decoration', '').removeClass('satcb-discountProcessed');
        $('[data-satcb-cart-discount]').removeAttr('data-satcb-cart-discount');
        $('#satcbDiscountFrame').remove();
        obj._dynamicCheckoutApplied = false;
    };

    obj.startWidget = function () {
        if (obj._started || (!vdEnabled && !fbtEnabled)) {
            return;
        }
        obj._started = true;
        tick();

        // Frequently Bought Together "Complete the bundle" on the cart page (FBT setting showOnCartPage). The core only
        // loads the FBT widget on product pages, so it is loaded from here.
        if (fbtEnabled && fbt.showOnCartPage === true && /\/cart\/?$/.test(window.location.pathname)
            && SATCB.widgetNames && typeof SATCB.loadWidget === 'function') {
            SATCB.loadWidget(SATCB.widgetNames.frequentlyBoughtTogether).done(function () {
                if (SATCB.Widgets.FrequentlyBoughtTogether && typeof SATCB.Widgets.FrequentlyBoughtTogether.startCartWidget === 'function') {
                    SATCB.Widgets.FrequentlyBoughtTogether.startCartWidget();
                }
            });
        }
    };

    return obj;
}(SATCB.Widgets.CartDiscounts || {}));
