--@region Player
---@class Player
---@field score number

GameConfig = { bonus = 8 }

---@param player Player
---@return number
function GetPlayerScore(player)
    return player.score + GameConfig.bonus
end
--@endregion

---@type Player
local player = { score = 42 }
local total = GetPlayerScore(player)
print(total)
