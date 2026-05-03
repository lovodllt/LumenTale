import type { CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BookOpen, Boxes, Clock3, MessageSquare, Play, Search, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import type { Character, Conversation, WorldPack } from "../lib/types";
import { formatTime } from "../lib/format";

type LibraryPageProps = {
  characters: Character[];
  conversations: Conversation[];
  worldPacks: WorldPack[];
  onRefresh: () => Promise<void>;
};

const coverStyle = (color: string) =>
  ({
    "--cover-color": color
  }) as CSSProperties;

export function LibraryPage({ characters, conversations, worldPacks, onRefresh }: LibraryPageProps) {
  const { itemType, itemId } = useParams();
  const navigate = useNavigate();
  const selectedMode =
    itemType === "world"
      ? "world"
      : itemType === "character"
        ? "character"
        : characters[0]
          ? "character"
          : "world";

  const selectedCharacter =
    selectedMode === "character"
      ? characters.find((character) => character.id === itemId) ?? characters[0]
      : null;
  const selectedWorld =
    selectedMode === "world"
      ? worldPacks.find((pack) => pack.id === itemId) ?? worldPacks[0]
      : null;

  const selectedConversations = conversations
    .filter((conversation) =>
      selectedMode === "character"
        ? conversation.characterId === selectedCharacter?.id
        : conversation.worldPackId === selectedWorld?.id
    )
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  const lastConversation = selectedConversations[0];

  const startCharacterConversation = async () => {
    if (!selectedCharacter) return;
    const conversation = await api.createConversation({ characterId: selectedCharacter.id });
    await onRefresh();
    navigate(`/chat/${conversation.id}`);
  };

  const startWorldConversation = async () => {
    if (!selectedWorld) return;
    const conversation = await api.createConversation({ worldPackId: selectedWorld.id });
    await onRefresh();
    navigate(`/chat/${conversation.id}`);
  };

  if (!selectedCharacter && !selectedWorld) {
    return (
      <div className="library-home">
        <div className="empty-state">
          <Sparkles size={28} />
          <p>资料库还是空的。导入角色卡或世界包后，这里会变成你的个人收藏架。</p>
        </div>
      </div>
    );
  }

  return (
    <div className="library-home">
      {selectedMode === "character" && selectedCharacter ? (
        <section className="library-hero" style={coverStyle(selectedCharacter.avatarColor)}>
          <div className="hero-copy">
            <span className="library-kicker">当前角色卡</span>
            <h2>{selectedCharacter.name}</h2>
            <p>{selectedCharacter.description}</p>
            <div className="hero-tags">
              {selectedCharacter.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
            <div className="hero-actions">
              {lastConversation ? (
                <Link className="primary-button" to={`/chat/${lastConversation.id}`}>
                  <Play size={16} /> 继续聊天
                </Link>
              ) : (
                <button className="primary-button" onClick={startCharacterConversation}>
                  <Play size={16} /> 开始聊天
                </button>
              )}
              <Link className="ghost-button" to={`/characters/${selectedCharacter.id}`}>
                查看角色卡
              </Link>
            </div>
          </div>
          <div className="hero-cover">
            <div className="cover-art large" style={coverStyle(selectedCharacter.avatarColor)}>
              {selectedCharacter.avatarUrl ? <img src={selectedCharacter.avatarUrl} alt="" /> : <span>{selectedCharacter.name.slice(0, 1)}</span>}
            </div>
          </div>
        </section>
      ) : selectedWorld ? (
        <section className="library-hero" style={coverStyle(selectedWorld.coverColor)}>
          <div className="hero-copy">
            <span className="library-kicker">当前世界包</span>
            <h2>{selectedWorld.name}</h2>
            <p>{selectedWorld.description}</p>
            <div className="hero-tags">
              {selectedWorld.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
            <div className="hero-actions">
              {lastConversation ? (
                <Link className="primary-button" to={`/chat/${lastConversation.id}`}>
                  <Play size={16} /> 继续游玩
                </Link>
              ) : (
                <button className="primary-button" onClick={startWorldConversation}>
                  <Play size={16} /> 开始游玩
                </button>
              )}
              <Link className="ghost-button" to={`/worldpacks/${selectedWorld.id}`}>
                查看世界页
              </Link>
            </div>
          </div>
          <div className="hero-cover">
            <div className="cover-art large world" style={coverStyle(selectedWorld.coverColor)}>
              {selectedWorld.coverUrl ? <img src={selectedWorld.coverUrl} alt="" /> : <span>{selectedWorld.name.slice(0, 1)}</span>}
            </div>
          </div>
        </section>
      ) : null}

      <section className="library-content">
        <aside className="library-shelf">
          <div className="shelf-head">
            <h3>资料库</h3>
            <label>
              <Search size={15} />
              <input placeholder="搜索收藏..." />
            </label>
          </div>

          <h3 className="shelf-section-title">我的角色卡</h3>
          <div className="shelf-list">
            {characters.map((character) => {
              const count = conversations.filter((item) => item.characterId === character.id).length;
              return (
                <button
                  key={character.id}
                  className={`shelf-card ${selectedMode === "character" && character.id === selectedCharacter?.id ? "active" : ""}`}
                  onClick={() => navigate(`/library/character/${character.id}`)}
                >
                  <div className="cover-art" style={coverStyle(character.avatarColor)}>
                    {character.avatarUrl ? <img src={character.avatarUrl} alt="" /> : <span>{character.name.slice(0, 1)}</span>}
                  </div>
                  <div>
                    <strong>{character.name}</strong>
                    <small>{count} 个存档</small>
                  </div>
                </button>
              );
            })}
          </div>

          <h3 className="shelf-section-title">我的世界包</h3>
          <div className="shelf-list">
            {worldPacks.map((pack) => (
              <button
                className={`shelf-card ${selectedMode === "world" && pack.id === selectedWorld?.id ? "active" : ""}`}
                key={pack.id}
                onClick={() => navigate(`/library/world/${pack.id}`)}
              >
                <div className="cover-art world" style={coverStyle(pack.coverColor)}>
                  {pack.coverUrl ? <img src={pack.coverUrl} alt="" /> : <span>{pack.name.slice(0, 1)}</span>}
                </div>
                <div>
                  <strong>{pack.name}</strong>
                  <small>{pack.worldbookIds.length} 组设定</small>
                </div>
              </button>
            ))}
          </div>
        </aside>

        <main className="library-detail">
          {selectedMode === "character" && selectedCharacter ? (
            <>
              <section className="detail-block">
                <div className="section-head compact">
                  <div>
                    <h2>简介</h2>
                  </div>
                </div>
                <p className="long-copy">{selectedCharacter.personality || selectedCharacter.scenario || selectedCharacter.description}</p>
              </section>

              <section className="detail-block">
                <div className="section-head compact">
                  <div>
                    <h2>对话存档</h2>
                    <p>这个角色玩过的聊天都会集中在这里。</p>
                  </div>
                </div>
                <div className="save-list">
                  {selectedConversations.map((conversation) => (
                    <Link className="save-row" key={conversation.id} to={`/chat/${conversation.id}`}>
                      <MessageSquare size={18} />
                      <div>
                        <strong>{conversation.title}</strong>
                        <span>{conversation.messages[conversation.messages.length - 1]?.content ?? "空存档"}</span>
                      </div>
                      <small>
                        <Clock3 size={14} /> {formatTime(conversation.updatedAt)}
                      </small>
                    </Link>
                  ))}
                  {selectedConversations.length === 0 && (
                    <div className="empty-inline">这个角色还没有聊天存档。</div>
                  )}
                </div>
              </section>
            </>
          ) : selectedWorld ? (
            <>
              <section className="detail-block">
                <div className="section-head compact">
                  <div>
                    <h2>简介</h2>
                  </div>
                </div>
                <p className="long-copy">{selectedWorld.subtitle || selectedWorld.description}</p>
              </section>

              <section className="detail-block">
                <div className="section-head compact">
                  <div>
                    <h2>已挂接设定</h2>
                    <p>这个世界包当前已经挂接的设定组数量。</p>
                  </div>
                </div>
                <div className="mode-grid">
                  <article className="active">
                    <BookOpen size={18} />
                    <strong>{selectedWorld.worldbookIds.length} 组设定</strong>
                    <span>世界包已经接入的设定内容。</span>
                  </article>
                </div>
              </section>

              <section className="detail-block">
                <div className="section-head compact">
                  <div>
                    <h2>对话存档</h2>
                    <p>这个世界包玩过的聊天都会集中在这里。</p>
                  </div>
                </div>
                <div className="save-list">
                  {selectedConversations.map((conversation) => (
                    <Link className="save-row" key={conversation.id} to={`/chat/${conversation.id}`}>
                      <MessageSquare size={18} />
                      <div>
                        <strong>{conversation.title}</strong>
                        <span>{conversation.messages[conversation.messages.length - 1]?.content ?? "空存档"}</span>
                      </div>
                      <small>
                        <Clock3 size={14} /> {formatTime(conversation.updatedAt)}
                      </small>
                    </Link>
                  ))}
                  {selectedConversations.length === 0 && (
                    <div className="empty-inline">这个世界包还没有聊天存档。</div>
                  )}
                </div>
              </section>
            </>
          ) : null}
        </main>
      </section>
    </div>
  );
}
