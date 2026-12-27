'use strict';

function codingCommentRule(market, interfaceLanguage) {
  const international = market ? market === 'intl' : interfaceLanguage === 'en';
  return international
    ? 'Write all code comments and docstrings in English, regardless of the explanation language, question language, or response template. This rule applies only to comments and docstrings.'
    : '';
}

module.exports = { codingCommentRule };
